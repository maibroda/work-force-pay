/**
 * End-of-service settlement. For an approved exit it works out what's owed on top of the final
 * month's pay (unused leave, gratuity, severance, notice pay / recovery) from the organization's
 * HR policy, lets HR/payroll add manual lines (loan recovery, unreturned property, ex-gratia),
 * then runs it through review: prepared → submitted → approved (a different person, with the
 * clearance checklist done) → released.
 *
 * "Release" doesn't pay anyone directly. It creates approved OtherEarning / Deduction rows in the
 * payroll period containing the last working date, so PAYE, pension, the payslip, payment batches
 * and GL posting all happen in the normal payroll run — or a supplementary run if that period is
 * already locked. The settlement never touches money outside payroll.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { computeSettlementLines, settlementTotals } from "@/lib/eos";
import { Exact } from "@/lib/exact-fraction";
import { num } from "@/lib/money";
import { koboFromNaira, koboToString, subKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { assertCan, BusinessError, db, toJson, type Tx } from "./_base";
import { logAudit } from "./audit";
import { holidayRecoveryBalance, holidayRecoveryEnabled } from "./holiday-recovery";
import { eosPolicyOf, getHrPolicy } from "./hr-policy";
import { outstandingKitValue } from "./inventory";
import { getLeavePolicy } from "./leave";
import { employeeLoanBalances } from "./loans";
import { nextNumber } from "./numbering";

const DEDUCTION_CODES = ["LOAN", "SALARY_ADVANCE", "RECOVERY", "PENALTY", "OTHER"] as const;

export const prepareOverridesSchema = z.object({
  monthlyGrossOverride: z.coerce.number().positive().optional(),
  monthlyBasicOverride: z.coerce.number().positive().optional(),
});

/** What monthly pay the formulas should use, and where it came from. */
async function payReference(
  ctx: Ctx,
  employeeId: string,
  lastWorkingDate: Date,
  ov: z.output<typeof prepareOverridesSchema>,
) {
  const notes: string[] = [];
  let monthlyGross = 0;
  let basicShare: Exact = Exact.int(1);
  let source = "";
  if (ov.monthlyGrossOverride) {
    monthlyGross = ov.monthlyGrossOverride;
    source = "Entered manually";
  } else {
    const rec = await db.payrollRecord.findFirst({
      where: {
        organizationId: ctx.orgId,
        employeeId,
        monthlyGross: { gt: 0 },
        run: { type: "REGULAR", status: { not: "SUPERSEDED" } },
      },
      include: { run: { include: { period: true } } },
      orderBy: { run: { period: { endDate: "desc" } } },
    });
    if (rec) {
      monthlyGross = num(rec.monthlyGross);
      const basic = (rec.lines as Array<{ type: string; code: string; amount: number }>).find(
        (l) => l.type === "EARNING" && l.code === "BASIC",
      );
      const earned = num(rec.earnedGross);
      if (basic && earned > 0) basicShare = Exact.ratio(koboFromNaira(num(basic.amount), "Basic pay"), koboFromNaira(earned, "Earned gross"));
      else notes.push("Basic pay couldn't be read from the latest payslip — gross is used for basic-based formulas.");
      source = `Latest payroll (${rec.run.period.name}) contractual gross`;
    } else {
      const rate = await db.employeePayRate.findFirst({
        where: {
          organizationId: ctx.orgId,
          employeeId,
          effectiveFrom: { lte: lastWorkingDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: lastWorkingDate } }],
        },
        orderBy: { effectiveFrom: "desc" },
      });
      if (rate) {
        monthlyGross = num(rate.monthlyGross);
        source = "Personal pay rate in force at the last working date";
        notes.push("No payroll history — basic pay is unknown, so gross is used for basic-based formulas.");
      }
    }
  }
  if (!monthlyGross)
    throw new BusinessError("No pay reference was found for this employee — enter their monthly gross pay manually.");
  if (ov.monthlyBasicOverride) {
    if (ov.monthlyBasicOverride > monthlyGross) throw new BusinessError("Basic pay can't exceed gross pay.");
    basicShare = Exact.fromNumber(ov.monthlyBasicOverride).div(Exact.fromNumber(monthlyGross));
    source += "; basic entered manually";
  }
  return { monthlyGross, basicShare, source, notes };
}

async function recomputeTotals(tx: Tx, settlementId: string) {
  const lines = await tx.exitSettlementLine.findMany({ where: { settlementId } });
  const t = settlementTotals(lines.map((l) => ({ kind: l.kind, amount: num(l.amount) })));
  return tx.exitSettlement.update({ where: { id: settlementId }, data: t });
}

/** Creates the settlement for an approved exit, or recomputes its system lines while it's still a draft. */
export async function prepareSettlement(
  ctx: Ctx,
  exitRecordId: string,
  rawOverrides: z.input<typeof prepareOverridesSchema> = {},
) {
  assertCan(ctx, "settlement.manage");
  const exit = await db.exitRecord.findFirst({
    where: { id: exitRecordId, organizationId: ctx.orgId },
    include: { employee: true, settlement: true },
  });
  if (!exit) throw new BusinessError("Exit record not found.");
  if (exit.status !== "APPROVED") throw new BusinessError("Approve the exit before preparing its settlement.");
  const existing = exit.settlement;
  if (existing && !["DRAFT", "CANCELLED"].includes(existing.status))
    throw new BusinessError(`This settlement is already ${existing.status.replace(/_/g, " ").toLowerCase()} and can't be recomputed.`);

  const previous = (existing?.calcTrace as { overrides?: z.input<typeof prepareOverridesSchema> } | null)?.overrides;
  const ov = prepareOverridesSchema.parse(Object.keys(rawOverrides).length ? rawOverrides : (previous ?? {}));
  const emp = exit.employee;
  const [policy, leavePolicy, pay, leave] = await Promise.all([
    getHrPolicy(ctx.orgId),
    getLeavePolicy(ctx.orgId),
    payReference(ctx, emp.id, exit.lastWorkingDate, ov),
    db.leaveRequest.findMany({
      where: { organizationId: ctx.orgId, employeeId: emp.id, status: "APPROVED" },
      select: { cycleStart: true, workingDays: true },
    }),
  ]);
  const eosPolicy = eosPolicyOf(policy);
  const res = computeSettlementLines(
    {
      exitType: exit.exitType,
      reasonCategory: exit.reasonCategory,
      summaryDismissal: exit.summaryDismissal,
      employmentDate: emp.employmentDate,
      noticeDate: exit.noticeDate,
      lastWorkingDate: exit.lastWorkingDate,
      noticeRequiredDays: exit.noticePeriodDays ?? policy.defaultNoticeDays,
      monthlyGross: pay.monthlyGross,
      basicShare: pay.basicShare,
      annualLeaveDays: leavePolicy.annualDays,
      leaveEligibilityMonths: leavePolicy.eligibilityMonths,
      approvedLeave: leave,
    },
    eosPolicy,
  );
  const trace = toJson({
    overrides: ov,
    payBasis: { source: pay.source, monthlyGross: pay.monthlyGross, basicShare: Number(pay.basicShare.mul(Exact.int(10000)).round()) / 10000 },
    rules: eosPolicy,
    notes: [...pay.notes, ...res.notes],
  });

  return db.$transaction(async (tx) => {
    const data = {
      status: "DRAFT" as const,
      monthlyGross: pay.monthlyGross,
      monthlyBasic: res.monthlyBasic,
      dailyRate: res.dailyRate,
      payBasisSource: pay.source,
      serviceDays: res.serviceDays,
      serviceYears: res.serviceYears,
      leaveAccruedDays: res.leaveAccruedDays,
      leaveTakenDays: res.leaveTakenDays,
      leavePayableDays: res.leavePayableDays,
      noticeRequiredDays: res.noticeRequiredDays,
      noticeServedDays: res.noticeServedDays,
      noticeShortfallDays: res.noticeShortfallDays,
      calcTrace: trace,
      computedAt: new Date(),
      preparedBy: ctx.name,
      preparedById: ctx.userId,
      submittedAt: null,
      approvedBy: null,
      approvedAt: null,
      remarks: null,
    };
    const s = existing
      ? await tx.exitSettlement.update({ where: { id: existing.id }, data })
      : await tx.exitSettlement.create({
          data: {
            ...data,
            organizationId: ctx.orgId,
            settlementNumber: await nextNumber(tx, ctx.orgId, "SETTLEMENT"),
            exitRecordId: exit.id,
            employeeId: emp.id,
          },
        });
    await tx.exitSettlementLine.deleteMany({ where: { settlementId: s.id, manual: false } });
    if (res.lines.length)
      await tx.exitSettlementLine.createMany({
        data: res.lines.map((l, i) => ({
          organizationId: ctx.orgId,
          settlementId: s.id,
          kind: l.kind,
          code: l.code,
          description: l.description,
          quantity: l.quantity,
          rate: l.rate,
          amount: l.amount,
          taxable: l.taxable,
          sortOrder: i,
        })),
      });
    const out = await recomputeTotals(tx, s.id);
    await logAudit(
      ctx,
      {
        action: existing ? "SETTLEMENT_RECOMPUTE" : "SETTLEMENT_PREPARE",
        entity: "ExitSettlement",
        entityId: s.id,
        newValue: { number: s.settlementNumber, lines: res.lines.length, gross: out.grossEarnings, deductions: out.totalDeductions },
      },
      tx,
    );
    return out;
  });
}

export const manualLineSchema = z.object({
  kind: z.enum(["EARNING", "DEDUCTION"]),
  code: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.toUpperCase().replace(/\s+/g, "_") : undefined)),
  description: z.string().trim().min(3, "Describe the line"),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  taxable: z.boolean().default(true),
});

async function loadSettlement(ctx: Ctx, id: string) {
  const s = await db.exitSettlement.findFirst({ where: { id, organizationId: ctx.orgId }, include: { exitRecord: true, employee: true } });
  if (!s) throw new BusinessError("Settlement not found.");
  return s;
}

const draftOnly = (s: { status: string }) => {
  if (s.status !== "DRAFT") throw new BusinessError(`This settlement is ${s.status.replace(/_/g, " ").toLowerCase()} — lines can only change while it's a draft.`);
};

/**
 * What the audit log says about a settlement line being added or removed: its id, kind, code, amount and flags, never its description. The amount stays because the log is the money trail for a
 * settlement; the description is free text that HR or payroll type, held on the line itself. The audit log, which the administrators and the auditor read, is append-only and cannot be reached when a
 * person is erased.
 */
const lineAudit = (l: { id: string; kind: string; code: string; amount: unknown; taxable: boolean; manual: boolean; loanId: string | null; holidayAdjustmentId?: string | null }) => ({
  lineId: l.id,
  kind: l.kind,
  code: l.code,
  amount: num(l.amount),
  taxable: l.taxable,
  manual: l.manual,
  ...(l.loanId ? { loanId: l.loanId } : {}),
  ...(l.holidayAdjustmentId ? { holidayAdjustmentId: l.holidayAdjustmentId } : {}),
});

/** Loan recovery, unreturned property, ex-gratia payment… anything the policy can't know about. */
export async function addManualLine(ctx: Ctx, settlementId: string, raw: z.input<typeof manualLineSchema>) {
  assertCan(ctx, "settlement.manage");
  const v = manualLineSchema.parse(raw);
  const s = await loadSettlement(ctx, settlementId);
  draftOnly(s);
  const code = v.code ?? (v.kind === "EARNING" ? "EX_GRATIA" : "RECOVERY");
  if (v.kind === "DEDUCTION" && !(DEDUCTION_CODES as readonly string[]).includes(code))
    throw new BusinessError(`A recovery must be one of: ${DEDUCTION_CODES.map((c) => c.replace(/_/g, " ").toLowerCase()).join(", ")}.`);
  return db.$transaction(async (tx) => {
    const max = await tx.exitSettlementLine.aggregate({ where: { settlementId }, _max: { sortOrder: true } });
    const line = await tx.exitSettlementLine.create({
      data: {
        organizationId: ctx.orgId,
        settlementId,
        kind: v.kind,
        code,
        description: v.description,
        amount: v.amount,
        taxable: v.kind === "EARNING" ? v.taxable : false,
        manual: true,
        sortOrder: (max._max.sortOrder ?? -1) + 1,
      },
    });
    await recomputeTotals(tx, settlementId);
    await logAudit(ctx, { action: "SETTLEMENT_LINE_ADD", entity: "ExitSettlement", entityId: settlementId, newValue: lineAudit(line) }, tx);
    return line;
  });
}

/** Adds the value of uniform & kit the leaver still holds as a recovery — one click instead of working it out by hand. */
export async function addKitRecovery(ctx: Ctx, settlementId: string) {
  assertCan(ctx, "settlement.manage");
  const s = await loadSettlement(ctx, settlementId);
  draftOnly(s);
  const held = await outstandingKitValue(ctx.orgId, s.employeeId);
  if (!held.items) throw new BusinessError("This employee isn't holding any uniform or kit.");
  if (held.value <= 0) throw new BusinessError("The kit this employee holds has no recorded value, so there's nothing to recover.");
  const existing = await db.exitSettlementLine.findFirst({
    where: { settlementId, manual: true, description: { startsWith: "Unreturned uniform & kit" } },
  });
  if (existing) throw new BusinessError("A kit recovery is already on this settlement — remove it first to add it again.");
  return addManualLine(ctx, settlementId, {
    kind: "DEDUCTION",
    code: "RECOVERY",
    description: `Unreturned uniform & kit — ${held.items} item(s)`,
    amount: held.value,
    taxable: false,
  });
}

/**
 * Recovers what the leaver still owes on staff loans and advances — one recovery line per loan, for
 * the part not already queued in payroll. On release each line becomes a deduction that is recorded
 * against its loan, so the loan's balance falls when that payroll is locked.
 */
export async function addLoanRecovery(ctx: Ctx, settlementId: string) {
  assertCan(ctx, "settlement.manage");
  const s = await loadSettlement(ctx, settlementId);
  draftOnly(s);
  const owing = (await employeeLoanBalances(ctx.orgId, s.employeeId)).filter((l) => l.unscheduled > 0);
  if (!owing.length) throw new BusinessError("This employee has no loan balance left to recover (anything outstanding is already queued in payroll).");
  const already = await db.exitSettlementLine.findMany({ where: { settlementId, loanId: { in: owing.map((l) => l.id) } }, select: { loanId: true } });
  const todo = owing.filter((l) => !already.some((a) => a.loanId === l.id));
  if (!todo.length) throw new BusinessError("Every outstanding loan is already on this settlement.");
  return db.$transaction(async (tx) => {
    const max = await tx.exitSettlementLine.aggregate({ where: { settlementId }, _max: { sortOrder: true } });
    let order = (max._max.sortOrder ?? -1) + 1;
    const lines = [];
    for (const l of todo)
      lines.push(
        await tx.exitSettlementLine.create({
          data: {
            organizationId: ctx.orgId,
            settlementId,
            kind: "DEDUCTION",
            code: l.type === "SALARY_ADVANCE" ? "SALARY_ADVANCE" : "LOAN",
            description: `${l.type === "SALARY_ADVANCE" ? "Salary advance" : "Staff loan"} ${l.loanNumber} — balance`,
            amount: l.unscheduled,
            taxable: false,
            manual: true,
            loanId: l.id,
            sortOrder: order++,
          },
        }),
      );
    await recomputeTotals(tx, settlementId);
    await logAudit(ctx, { action: "SETTLEMENT_LOAN_RECOVERY", entity: "ExitSettlement", entityId: settlementId, newValue: { loans: todo.map((l) => l.loanNumber) } }, tx);
    return lines;
  });
}

/**
 * Offers a leaver's overpaid holiday pay (piece C3): one manual Recovery deduction line for the balance still owed on each overpayment (an approved holiday adjustment with a negative net difference), for the settlement's OWN preparer and
 * approver to keep or remove. It is never taken silently and never added by itself, and only while the company's recovery switch is on. On release the line becomes a deduction in the payroll period, a cut is recorded against the settlement, and the
 * adjustment is recovered; a line removed from the settlement leaves the adjustment open (it can still be waived).
 */
export async function addHolidayRecovery(ctx: Ctx, settlementId: string) {
  assertCan(ctx, "settlement.manage");
  const s = await loadSettlement(ctx, settlementId);
  draftOnly(s);
  if (!(await holidayRecoveryEnabled(ctx.orgId))) throw new BusinessError("Recovery of overpaid holiday pay is not switched on for this company (a company administrator switches it on in Payroll, Hourly pay).");
  const adjustments = await db.holidayAdjustment.findMany({ where: { organizationId: ctx.orgId, employeeId: s.employeeId, status: { in: ["APPROVED", "RECOVERING"] }, netDifference: { lt: 0 } }, orderBy: [{ holidayDate: "asc" }, { id: "asc" }] });
  const owing: Array<{ adj: (typeof adjustments)[number]; balance: Kobo }> = [];
  for (const adj of adjustments) {
    const b = await holidayRecoveryBalance(db, ctx.orgId, adj);
    if (b.balance > 0) owing.push({ adj, balance: b.balance });
  }
  if (!owing.length) throw new BusinessError("This employee has no overpaid holiday pay left to recover.");
  const already = await db.exitSettlementLine.findMany({ where: { settlementId, holidayAdjustmentId: { in: owing.map((o) => o.adj.id) } }, select: { holidayAdjustmentId: true } });
  const todo = owing.filter((o) => !already.some((a) => a.holidayAdjustmentId === o.adj.id));
  if (!todo.length) throw new BusinessError("Every overpayment of holiday pay is already on this settlement.");
  return db.$transaction(async (tx) => {
    const max = await tx.exitSettlementLine.aggregate({ where: { settlementId }, _max: { sortOrder: true } });
    let order = (max._max.sortOrder ?? -1) + 1;
    const lines = [];
    for (const o of todo)
      lines.push(
        await tx.exitSettlementLine.create({
          data: { organizationId: ctx.orgId, settlementId, kind: "DEDUCTION", code: "RECOVERY", description: `Overpaid holiday pay (holiday ${iso(o.adj.holidayDate)}) — balance`, amount: koboToString(o.balance), taxable: false, manual: true, holidayAdjustmentId: o.adj.id, sortOrder: order++ },
        }),
      );
    await recomputeTotals(tx, settlementId);
    await logAudit(ctx, { action: "SETTLEMENT_HOLIDAY_RECOVERY", entity: "ExitSettlement", entityId: settlementId, newValue: { holidayAdjustments: todo.map((o) => o.adj.id) } }, tx);
    return lines;
  });
}

export async function removeManualLine(ctx: Ctx, lineId: string) {
  assertCan(ctx, "settlement.manage");
  const line = await db.exitSettlementLine.findFirst({ where: { id: lineId, organizationId: ctx.orgId }, include: { settlement: true } });
  if (!line) throw new BusinessError("Settlement line not found.");
  draftOnly(line.settlement);
  if (!line.manual) throw new BusinessError("Policy-calculated lines can't be deleted — change the HR policy or the exit details and recompute.");
  await db.$transaction(async (tx) => {
    await tx.exitSettlementLine.delete({ where: { id: lineId } });
    await recomputeTotals(tx, line.settlementId);
    await logAudit(ctx, { action: "SETTLEMENT_LINE_REMOVE", entity: "ExitSettlement", entityId: line.settlementId, oldValue: lineAudit(line) }, tx);
  });
}

export async function submitSettlement(ctx: Ctx, id: string) {
  assertCan(ctx, "settlement.manage");
  const s = await loadSettlement(ctx, id);
  draftOnly(s);
  const lines = await db.exitSettlementLine.count({ where: { settlementId: id } });
  if (!lines) throw new BusinessError("There is nothing to settle — no earnings or recoveries. Cancel the settlement instead.");
  const u = await db.exitSettlement.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date() } });
  await logAudit(ctx, { action: "SETTLEMENT_SUBMIT", entity: "ExitSettlement", entityId: id, newValue: { number: s.settlementNumber } });
  return u;
}

/** Clearance steps that must be done before the money is approved. */
async function outstandingClearance(orgId: string, exitRecordId: string) {
  const tasks = await db.exitTask.findMany({
    where: { organizationId: orgId, exitRecordId, status: "PENDING", mandatory: true, blocksSettlement: true },
    orderBy: { sortOrder: "asc" },
  });
  return tasks.map((t) => t.taskName);
}

export async function approveSettlement(ctx: Ctx, id: string) {
  assertCan(ctx, "settlement.approve");
  const s = await loadSettlement(ctx, id);
  if (s.status !== "PENDING_APPROVAL") throw new BusinessError(`This settlement is ${s.status.replace(/_/g, " ").toLowerCase()}, not awaiting approval.`);
  if (s.preparedById === ctx.userId) throw new BusinessError("You prepared this settlement — someone else must approve it.");
  const outstanding = await outstandingClearance(ctx.orgId, s.exitRecordId);
  if (outstanding.length)
    throw new BusinessError(`Clearance isn't finished — still outstanding: ${outstanding.join("; ")}. Complete or waive each step first.`);
  return db.$transaction(async (tx) => {
    const u = await tx.exitSettlement.update({ where: { id }, data: { status: "APPROVED", approvedBy: ctx.name, approvedAt: new Date() } });
    await tx.exitTask.updateMany({
      where: { exitRecordId: s.exitRecordId, systemKey: "FINAL_SETTLEMENT", status: "PENDING" },
      data: { status: "DONE", completedBy: ctx.name, completedAt: new Date() },
    });
    await logAudit(ctx, { action: "SETTLEMENT_APPROVE", entity: "ExitSettlement", entityId: id, newValue: { number: s.settlementNumber, net: num(s.netSettlement) } }, tx);
    return u;
  });
}

export async function returnSettlement(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "settlement.approve");
  if (!reason || reason.trim().length < 3) throw new BusinessError("Say what needs to change.");
  const s = await loadSettlement(ctx, id);
  if (s.status !== "PENDING_APPROVAL") throw new BusinessError("Only a settlement awaiting approval can be sent back.");
  const u = await db.exitSettlement.update({ where: { id }, data: { status: "DRAFT", submittedAt: null, remarks: reason.trim() } });
  // the number and the new status, never the reason (the settlement's remarks hold it)
  await logAudit(ctx, { action: "SETTLEMENT_RETURN", entity: "ExitSettlement", entityId: id, newValue: { number: s.settlementNumber, status: u.status } });
  return u;
}

export async function cancelSettlement(ctx: Ctx, id: string, reason: string) {
  if (!reason || reason.trim().length < 3) throw new BusinessError("Give a reason for cancelling.");
  const s = await loadSettlement(ctx, id);
  try {
    assertCan(ctx, "settlement.manage");
  } catch {
    assertCan(ctx, "settlement.approve");
  }
  if (s.status === "RELEASED")
    throw new BusinessError("This settlement has already been released into payroll — correct it with a payroll adjustment (arrears or a deduction) instead.");
  if (s.status === "CANCELLED") throw new BusinessError("This settlement is already cancelled.");
  return db.$transaction(async (tx) => {
    const u = await tx.exitSettlement.update({ where: { id }, data: { status: "CANCELLED", remarks: reason.trim() } });
    if (s.status === "APPROVED")
      await tx.exitTask.updateMany({
        where: { exitRecordId: s.exitRecordId, systemKey: "FINAL_SETTLEMENT", status: "DONE" },
        data: { status: "PENDING", completedBy: null, completedAt: null },
      });
    // the number and the new status, never the reason (the settlement's remarks hold it)
    await logAudit(ctx, { action: "SETTLEMENT_CANCEL", entity: "ExitSettlement", entityId: id, newValue: { number: s.settlementNumber, status: u.status } }, tx);
    return u;
  });
}

/** The payroll period a settlement must be released into: the one containing the last working date. */
export async function releasePeriodFor(ctx: Ctx, exitRecordId: string) {
  const exit = await db.exitRecord.findFirst({ where: { id: exitRecordId, organizationId: ctx.orgId } });
  if (!exit) return null;
  return db.payrollPeriod.findFirst({
    where: { organizationId: ctx.orgId, startDate: { lte: exit.lastWorkingDate }, endDate: { gte: exit.lastWorkingDate } },
  });
}

const LOCKED = ["LOCKED", "PAID", "CLOSED"];

export async function releaseSettlement(ctx: Ctx, id: string, periodId: string) {
  assertCan(ctx, "settlement.approve");
  const s = await loadSettlement(ctx, id);
  if (s.status !== "APPROVED") throw new BusinessError("Only an approved settlement can be released into payroll.");
  const period = await db.payrollPeriod.findFirst({ where: { id: periodId, organizationId: ctx.orgId } });
  if (!period) throw new BusinessError("Payroll period not found.");
  const lwd = s.exitRecord.lastWorkingDate;
  // An exited employee only appears in the payroll for the period they last worked in.
  if (lwd < period.startDate || lwd > period.endDate)
    throw new BusinessError(`${s.employee.employeeNumber}'s last working day is ${iso(lwd)} — release into the payroll period that contains it.`);
  if (period.status === "APPROVED")
    throw new BusinessError(`${period.name} payroll is approved but not yet locked — lock it first (the settlement then goes in a supplementary run), or return it for recalculation.`);
  const lines = await db.exitSettlementLine.findMany({ where: { settlementId: id }, orderBy: { sortOrder: "asc" } });
  if (!lines.length) throw new BusinessError("This settlement has no lines.");

  return db.$transaction(async (tx) => {
    for (const l of lines) {
      if (l.kind === "EARNING") {
        const e = await tx.otherEarning.create({
          data: {
            organizationId: ctx.orgId,
            employeeId: s.employeeId,
            periodId,
            name: `End of service — ${l.description}`,
            amount: l.amount,
            taxable: l.taxable,
            reason: `Settlement ${s.settlementNumber}`,
            approvedBy: ctx.name,
            status: "APPROVED",
          },
        });
        await tx.exitSettlementLine.update({ where: { id: l.id }, data: { otherEarningId: e.id } });
      } else {
        // a line that recovers an overpayment of holiday pay is released only for a balance that is still owed (a payroll may have recovered part of it, or it may have been waived, since the line was added)
        let holiday: { adjustmentId: string; balance: Kobo } | null = null;
        if (l.holidayAdjustmentId) {
          const adj = await tx.holidayAdjustment.findFirst({ where: { id: l.holidayAdjustmentId, organizationId: ctx.orgId } });
          const b = adj ? await holidayRecoveryBalance(tx, ctx.orgId, adj) : null;
          if (!adj || !b || !["APPROVED", "RECOVERING"].includes(adj.status) || toKobo(l.amount) > b.balance)
            throw new BusinessError("The recovery balance has changed since a line for overpaid holiday pay was added to this settlement (a payroll recovered or waived part of it): remove the line and add it again.");
          holiday = { adjustmentId: adj.id, balance: b.balance };
        }
        const type = (DEDUCTION_CODES as readonly string[]).includes(l.code) ? l.code : l.code === "NOTICE_RECOVERY" ? "RECOVERY" : "OTHER";
        const ded = await tx.deduction.create({
          data: {
            organizationId: ctx.orgId,
            employeeId: s.employeeId,
            deductionType: type as never,
            amount: l.amount,
            periodId,
            reason: l.description,
            authorityReference: s.settlementNumber,
            requestedBy: s.preparedBy,
            approvedBy: ctx.name,
            status: "APPROVED",
          },
        });
        await tx.exitSettlementLine.update({ where: { id: l.id }, data: { deductionId: ded.id } });
        // A loan recovery is also an instalment of that loan, repaid once this payroll is locked.
        if (l.loanId)
          await tx.loanInstallment.create({
            data: { organizationId: ctx.orgId, loanId: l.loanId, kind: "SETTLEMENT", amount: l.amount, deductionId: ded.id, periodId, createdBy: ctx.name },
          });
        // an overpayment of holiday pay: a cut recorded against the settlement, and the adjustment recovered (or still recovering when only part of it was on the line)
        if (holiday) {
          const taken = toKobo(l.amount);
          const after = subKobo(holiday.balance, taken);
          await tx.holidayAdjustmentRecovery.create({ data: { organizationId: ctx.orgId, adjustmentId: holiday.adjustmentId, employeeId: s.employeeId, runId: `settlement:${id}`, recordId: null, amount: koboToString(taken), balanceAfter: koboToString(after) } });
          await tx.holidayAdjustment.update({ where: { id: holiday.adjustmentId }, data: { status: after <= 0 ? "RECOVERED" : "RECOVERING" } });
          await logAudit(ctx, { action: "HOLIDAY_RECOVERY_SETTLED", entity: "HolidayAdjustment", entityId: holiday.adjustmentId, newValue: { employeeId: s.employeeId, settlement: s.settlementNumber, amount: koboToString(taken), balanceAfter: koboToString(after) } }, tx);
        }
      }
    }
    const u = await tx.exitSettlement.update({
      where: { id },
      data: { status: "RELEASED", payrollPeriodId: periodId, releasedBy: ctx.name, releasedAt: new Date() },
    });
    await logAudit(
      ctx,
      { action: "SETTLEMENT_RELEASE", entity: "ExitSettlement", entityId: id, newValue: { number: s.settlementNumber, period: period.name, lines: lines.length } },
      tx,
    );
    return { settlement: u, route: LOCKED.includes(period.status) ? ("supplementary" as const) : ("regular" as const), periodName: period.name };
  });
}

// ───────────────────────────── Queries ─────────────────────────────

export async function listSettlements(ctx: Ctx, f: { status?: string } = {}) {
  assertCan(ctx, "payroll.view");
  return db.exitSettlement.findMany({
    where: { organizationId: ctx.orgId, ...(f.status ? { status: f.status as never } : {}) },
    include: { employee: true, exitRecord: true, payrollPeriod: true },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
}

export async function getSettlement(ctx: Ctx, id: string) {
  assertCan(ctx, "payroll.view");
  const s = await db.exitSettlement.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: {
      employee: { include: { category: true } },
      exitRecord: { include: { tasks: { orderBy: { sortOrder: "asc" } } } },
      payrollPeriod: true,
      lines: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!s) return null;
  const earningIds = s.lines.map((l) => l.otherEarningId).filter((x): x is string => Boolean(x));
  const deductionIds = s.lines.map((l) => l.deductionId).filter((x): x is string => Boolean(x));
  const [earnings, deductions, period] = await Promise.all([
    earningIds.length ? db.otherEarning.findMany({ where: { id: { in: earningIds } }, select: { status: true } }) : [],
    deductionIds.length ? db.deduction.findMany({ where: { id: { in: deductionIds } }, select: { status: true } }) : [],
    releasePeriodFor(ctx, s.exitRecordId),
  ]);
  const linked = [...earnings, ...deductions];
  return {
    ...s,
    paidThroughPayroll: linked.length > 0 && linked.every((x) => x.status === "PROCESSED"),
    suggestedPeriod: period,
    outstandingClearance: await outstandingClearance(ctx.orgId, s.exitRecordId),
    heldKit: await outstandingKitValue(ctx.orgId, s.employeeId),
    owingLoans: (await employeeLoanBalances(ctx.orgId, s.employeeId)).filter((l) => l.unscheduled > 0),
    owingHoliday: await owingHolidayPay(ctx.orgId, s.employeeId, s.lines.flatMap((l) => (l.holidayAdjustmentId ? [l.holidayAdjustmentId] : []))),
  };
}

/** The leaver's overpaid holiday pay still owed and not yet on this settlement (empty while the company's recovery switch is off), for the settlement screen's offer. Read for ONE company. */
async function owingHolidayPay(orgId: string, employeeId: string, onSettlement: string[]) {
  if (!(await holidayRecoveryEnabled(orgId))) return [];
  const adjustments = await db.holidayAdjustment.findMany({ where: { organizationId: orgId, employeeId, status: { in: ["APPROVED", "RECOVERING"] }, netDifference: { lt: 0 }, id: { notIn: onSettlement } }, orderBy: [{ holidayDate: "asc" }, { id: "asc" }] });
  const out: Array<{ id: string; date: string; balance: number }> = [];
  for (const adj of adjustments) {
    const b = await holidayRecoveryBalance(db, orgId, adj);
    if (b.balance > 0) out.push({ id: adj.id, date: iso(adj.holidayDate), balance: Number(koboToString(b.balance)) });
  }
  return out;
}

export async function settlementForExit(ctx: Ctx, exitRecordId: string) {
  assertCan(ctx, "payroll.view");
  return db.exitSettlement.findFirst({ where: { exitRecordId, organizationId: ctx.orgId } });
}

