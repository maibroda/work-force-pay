import type { Ctx } from "@/lib/auth/context";
import { num } from "@/lib/money";
import { groupPayeByState, STATE_NOT_RECORDED } from "@/lib/nigeria-states";
import { remittanceDueInfo, type DueInfo, type PayeTiming } from "@/lib/paye-dates";
import { totalOf } from "@/lib/payroll/pay-inputs";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { assertNotDemo } from "./demo-guard";
import { defaultPayingBank } from "./paying-banks";
import { nextNumber } from "./numbering";
import { EMPLOYER_COST_FIELDS, type EmployerCostField } from "./reports";
import { isRunFrom } from "@/lib/run-status";
import { toKobo } from "@/lib/money-exact";
import { statementOutcome, outcomeAllowed, confirmsPaid, type PaymentOutcome, type TransactionState } from "@/lib/payroll/payment-outcome";
import { applyOutcome, assertBatchesMatchApproval, assertMatchesApproval, assertMayMarkPaid, assertNoHold, isEvidenced, payableLinesOf, raiseHolds, settleBatch, settleRun } from "./payment-integrity";
import { assertNoOpenCriticalFindings } from "./reconciliation-findings";
import { assertPrePaymentCertified } from "./prepayment-gate";

/** The payee of the employee NHF line (it shares the NHF / Medical type with the employer's share); also how that line is recognised for its due date. */
export const NHF_EMPLOYEE_PAYEE = "Federal Mortgage Bank of Nigeria (employee NHF)";

/** RemittanceType value for each employer add-on cost field. */
const EMPLOYER_COST_REMITTANCE_TYPE: Record<EmployerCostField, string> = {
  itf: "ITF",
  nsitf: "NSITF",
  nhfMedical: "NHF_MEDICAL",
  insurance: "INSURANCE",
  uniformKits: "UNIFORM_KITS",
  recruitmentTraining: "RECRUITMENT_TRAINING",
  leaveReliever: "LEAVE_RELIEVER",
  outsourcingLeaveAllowance: "OUTSOURCING_LEAVE_ALLOWANCE",
};

/** Creates one payment batch per bank from a LOCKED payroll run. */
export async function createPaymentBatches(ctx: Ctx, runId: string) {
  assertCan(ctx, "payment.manage");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId } });
  if (!run) throw new BusinessError("Payroll run not found.");
  if (run.status !== "LOCKED")
    throw new BusinessError("Payments can only be generated from a locked payroll.");
  const existing = await db.paymentBatch.count({ where: { runId } });
  if (existing) throw new BusinessError("Payment batches already exist for this payroll run.");
  // payroll controls P5: only the payroll that was approved is paid, and a duplicate or missing bank detail holds the payments until someone who did not prepare or release it writes why
  await assertMatchesApproval(ctx, run, "batches");
  // an open critical finding (suspected fraud, a duplicate payment...) stops payments being made, in every company (payroll controls P6)
  await assertNoOpenCriticalFindings(ctx.orgId, runId);
  await raiseHolds(ctx, runId, await payableLinesOf(db, ctx.orgId, runId));
  const records = await db.payrollRecord.findMany({ where: { runId, netPay: { gt: 0 } } });
  // who each person is paid from is fixed now: their own paying bank, or the organization's default (docs/plans/paying-bank-files.md)
  const defaultBank = await defaultPayingBank(ctx.orgId);
  const own = new Map((await db.employee.findMany({ where: { id: { in: records.map((r) => r.employeeId) }, organizationId: ctx.orgId }, select: { id: true, payingBankId: true } })).map((e) => [e.id, e.payingBankId]));
  const byBank = new Map<string, typeof records>();
  for (const r of records)
    byBank.set(r.bankName ?? "UNKNOWN BANK", [...(byBank.get(r.bankName ?? "UNKNOWN BANK") ?? []), r]);
  return db.$transaction(async (tx) => {
    const batches = [];
    for (const [bank, list] of [...byBank.entries()].sort()) {
      const batchNumber = await nextNumber(tx, ctx.orgId, "PAYMENT_BATCH");
      const b = await tx.paymentBatch.create({
        data: {
          organizationId: ctx.orgId,
          runId,
          batchNumber,
          bankName: bank,
          totalAmount: totalOf(list.map((r) => num(r.netPay))),
          count: list.length,
          createdBy: ctx.name,
          transactions: {
            create: list.map((r) => ({
              organizationId: ctx.orgId,
              recordId: r.id,
              employeeId: r.employeeId,
              amount: r.netPay,
              bankName: r.bankName,
              accountNumber: r.accountNumber,
              accountName: r.accountName,
              payingBankId: own.get(r.employeeId) ?? defaultBank?.id ?? null,
            })),
          },
        },
      });
      batches.push(b);
    }
    await logAudit(
      ctx,
      {
        action: "PAYMENT_BATCHES_CREATE",
        entity: "PayrollRun",
        entityId: runId,
        newValue: { batches: batches.length },
      },
      tx,
    );
    return batches;
  });
}

/**
 * Releases a batch: every payment still outstanding in it becomes PAID ("batch released"); one already marked FAILED or REJECTED stays as it is. The batch, and then the payroll, is Paid only when
 * no payment is outstanding, failed or rejected. Refused while the payroll has a payment hold, or when the payments no longer add up to what was approved (payroll controls P5).
 */
export async function markBatchPaid(ctx: Ctx, batchId: string) {
  assertCan(ctx, "payment.manage");
  await assertNotDemo(ctx.orgId, "marking a payment batch as paid");
  const b = await db.paymentBatch.findFirst({
    where: { id: batchId, organizationId: ctx.orgId },
    include: { run: true },
  });
  if (!b) throw new BusinessError("Payment batch not found.");
  if (b.status === "PAID") throw new BusinessError("Batch is already paid.");
  await assertNoHold(ctx, b.runId, "release");
  await assertNoOpenCriticalFindings(ctx.orgId, b.runId);
  // payroll controls P6: where the two stages apply, nothing is released until someone independent has certified the payroll as reconciled BEFORE payment
  await assertPrePaymentCertified(ctx.orgId, b.run);
  await assertBatchesMatchApproval(ctx, b.run);
  await db.$transaction(async (tx) => {
    const pending = await tx.paymentTransaction.findMany({ where: { batchId, status: "PENDING" }, select: { id: true } });
    if (!pending.length) throw new BusinessError("Nothing in this batch is outstanding: every payment already has an outcome.");
    for (const t of pending) await tx.paymentTransaction.update({ where: { id: t.id }, data: { status: "PAID", bankReference: `${b.batchNumber}-${t.id.slice(-6).toUpperCase()}` } });
    await tx.paymentOutcomeEvent.createMany({
      data: pending.map((t) => ({ organizationId: ctx.orgId, transactionId: t.id, outcome: "PAID", source: "BATCH_RELEASE", evidence: `${b.batchNumber}-${t.id.slice(-6).toUpperCase()}`, byUserId: ctx.userId, by: ctx.name })),
    });
    await tx.paymentBatch.update({ where: { id: batchId }, data: { paidBy: ctx.name, paidByUserId: ctx.userId, paidAt: new Date() } });
    await settleBatch(tx, batchId);
    await settleRun(tx, ctx, b.runId);
    await logAudit(
      ctx,
      {
        action: "PAYMENT_BATCH_PAID",
        entity: "PaymentBatch",
        entityId: batchId,
        newValue: { amount: num(b.totalAmount), released: pending.length },
      },
      tx,
    );
  });
}

/**
 * Bank statement CSV: account_number,amount[,reference][,status], matched on account and the amount to the kobo. A status column (PAID, FAILED, REJECTED) gives each matched payment its outcome,
 * with the reference as evidence; without one the line is only ticked as matched. An unknown status refuses the whole statement before anything changes.
 */
export async function reconcileBatch(ctx: Ctx, batchId: string, csv: string) {
  assertCan(ctx, "payment.manage");
  const b = await db.paymentBatch.findFirst({
    where: { id: batchId, organizationId: ctx.orgId },
    include: { transactions: { orderBy: { id: "asc" }, include: { _count: { select: { retries: true } } } } },
  });
  if (!b) throw new BusinessError("Payment batch not found.");
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) throw new BusinessError("The statement is empty.");
  const header = lines[0].toLowerCase().split(",").map((h) => h.trim());
  const ai = header.indexOf("account_number");
  const mi = header.indexOf("amount");
  const ri = header.indexOf("reference");
  const si = header.indexOf("status");
  if (ai < 0 || mi < 0) throw new BusinessError("Statement needs account_number and amount columns.");
  const rows = lines.slice(1).map((line) => {
    const cols = line.split(",");
    const rawStatus = si >= 0 ? cols[si] : undefined;
    const outcome = statementOutcome(rawStatus);
    if (outcome === "UNKNOWN") throw new BusinessError(`The statement has a status "${(rawStatus ?? "").trim()}" that is not PAID, FAILED or REJECTED: ${line}`);
    let kobo: number | null = null;
    try {
      kobo = toKobo((cols[mi] ?? "").trim());
    } catch {
      kobo = null;
    }
    return { line, acct: cols[ai]?.trim(), kobo, reference: ri >= 0 ? (cols[ri] ?? "").trim() : "", outcome };
  });
  // docs/plans/statement-upload-proof.md: a line WITHOUT a status only ticks, so it takes a payment not yet ticked. A line WITH a status says what happened, so it may take any
  // payment that no statement has answered for yet, ticked or not; unticked ones first.
  const answered = new Set(
    (await db.paymentOutcomeEvent.findMany({ where: { organizationId: ctx.orgId, transactionId: { in: b.transactions.map((t) => t.id) }, source: "BANK_STATEMENT" }, select: { transactionId: true } })).map((e) => e.transactionId),
  );
  const unticked = b.transactions.filter((t) => !t.reconciled);
  const tickedUnanswered = b.transactions.filter((t) => t.reconciled && !answered.has(t.id));
  const used = new Set<string>();
  const canTake = (t: (typeof b.transactions)[number], o: PaymentOutcome) => outcomeAllowed(t.status as TransactionState, o) || confirmsPaid(t.status as TransactionState, o);
  const unmatched: string[] = [];
  let matched = 0;
  let matchedWithoutStatus = 0;
  let mayMarkPaid = false;
  let demoChecked = false;
  await db.$transaction(async (tx) => {
    for (const r of rows) {
      const pool = r.outcome ? [...unticked, ...tickedUnanswered] : unticked;
      const t =
        r.kobo === null ? undefined : pool.find((t) => !used.has(t.id) && t.accountNumber === r.acct && toKobo(t.amount) === r.kobo && (!r.outcome || canTake(t, r.outcome)));
      if (!t) {
        unmatched.push(r.line);
        continue;
      }
      // a line that makes a payment newly PAID needs what marking its batch paid needs. Asked once, of the payroll as it stood before this upload; a refusal leaves the whole statement unrecorded
      if (r.outcome === "PAID" && outcomeAllowed(t.status as TransactionState, r.outcome)) {
        // a demo company records no payment as paid, a replaced one included
        if (!demoChecked) {
          await assertNotDemo(ctx.orgId, "recording a payment as paid");
          demoChecked = true;
        }
        if (!mayMarkPaid && !t._count.retries) {
          await assertMayMarkPaid(ctx, b.runId);
          mayMarkPaid = true;
        }
      }
      await tx.paymentTransaction.update({ where: { id: t.id }, data: { reconciled: true, reconciledAt: new Date() } });
      // a statement line for a payment that is already paid (its batch was released) CONFIRMS it; if it was already confirmed another way it is only ticked as matched
      const alreadyConfirmed = r.outcome && confirmsPaid(t.status as TransactionState, r.outcome) && (await isEvidenced(tx, t.id));
      if (r.outcome && !alreadyConfirmed) await applyOutcome(tx, ctx, t.id, r.outcome, { source: "BANK_STATEMENT", evidence: r.reference });
      used.add(t.id);
      matched++;
      if (!r.outcome) matchedWithoutStatus++;
    }
  });
  const outstanding = unticked.filter((t) => !used.has(t.id)).length;
  await logAudit(ctx, {
    action: "BANK_RECONCILIATION",
    entity: "PaymentBatch",
    entityId: batchId,
    newValue: { matched, unmatched: unmatched.length, outstanding },
  });
  return { matched, matchedWithoutStatus, unmatchedStatementLines: unmatched, outstandingTransactions: outstanding };
}

export async function listBatches(ctx: Ctx, runId?: string) {
  return db.paymentBatch.findMany({
    where: { organizationId: ctx.orgId, ...(runId ? { runId } : {}) },
    // one waiting payment is enough to know whether there is anything left for Mark paid to release
    include: { run: { include: { period: true } }, _count: { select: { transactions: true } }, transactions: { where: { status: "PENDING" }, select: { id: true }, take: 1 } },
    orderBy: { createdAt: "desc" },
  });
}

export async function listTransactions(ctx: Ctx, batchId?: string) {
  return db.paymentTransaction.findMany({
    where: { organizationId: ctx.orgId, ...(batchId ? { batchId } : {}) },
    // an approved outside-bank request marks a payment whose reference is a cheque, receipt or transfer number, not the bank's (paid-outside-bank.ts)
    include: { employee: true, batch: true, retries: { select: { id: true }, take: 1 }, outsideBankRequests: { where: { status: "APPROVED" }, select: { id: true }, take: 1 } },
    orderBy: [{ batch: { batchNumber: "desc" } }, { employee: { employeeNumber: "asc" } }],
    take: 1000,
  });
}

/** PAYE (one line per state of residence) and pension (per PFA, employee + employer) remittance schedules. */
export async function generateRemittances(ctx: Ctx, runId: string) {
  assertCan(ctx, "payment.manage");
  await assertNotDemo(ctx.orgId, "a statutory remittance");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId } });
  if (!run) throw new BusinessError("Payroll run not found.");
  if (!isRunFrom(run.status, "LOCKED"))
    throw new BusinessError("Remittances can only be generated from a locked payroll.");
  const existing = await db.statutoryRemittance.count({ where: { runId } });
  if (existing) throw new BusinessError("Remittances already generated for this run.");
  const records = await db.payrollRecord.findMany({ where: { runId } });
  const paye = totalOf(records.map((r) => num(r.paye)));
  // The employee's own NHF contribution (a payslip line, present only when the payroll rule sets a rate), owed to the Federal Mortgage Bank of Nigeria
  const nhfAmounts = records.flatMap((r) => ((r.lines as unknown as Array<{ type: string; code: string; amount: number }>) ?? []).filter((l) => l.type === "DEDUCTION" && l.code === "NHF" && l.amount > 0).map((l) => l.amount));
  const nhfTotal = totalOf(nhfAmounts);
  const byPfa = new Map<string, { ee: number; er: number; n: number }>();
  for (const r of records) {
    if (!num(r.employeePension) && !num(r.employerPension)) continue;
    const k = r.pfa ?? "PFA NOT SPECIFIED";
    const cur = byPfa.get(k) ?? { ee: 0, er: 0, n: 0 };
    cur.ee = totalOf([cur.ee, num(r.employeePension)]);
    cur.er = totalOf([cur.er, num(r.employerPension)]);
    cur.n += 1;
    byPfa.set(k, cur);
  }
  const allocations = await db.payrollAllocation.findMany({ where: { runId } });
  const employerCosts = (Object.keys(EMPLOYER_COST_FIELDS) as EmployerCostField[])
    .map((field) => {
      const withAmt = allocations.filter((a) => num(a[field]) > 0);
      return {
        field,
        total: totalOf(withAmt.map((r) => num(r[field]))),
        headcount: new Set(withAmt.map((a) => a.employeeId)).size,
      };
    })
    .filter((c) => c.total > 0);
  // PAYE goes to the tax authority of each worker's state of residence: one line per state (anyone without a recognised state is on "State not recorded").
  const payeLines = groupPayeByState(records.map((r) => ({ payeState: r.payeState, paye: num(r.paye) })));
  await db.$transaction(async (tx) => {
    for (const line of payeLines)
      await tx.statutoryRemittance.create({
        data: {
          organizationId: ctx.orgId,
          runId,
          type: "PAYE",
          payee: line.state === STATE_NOT_RECORDED ? `${STATE_NOT_RECORDED} (PAYE)` : `${line.state} Internal Revenue Service (PAYE)`,
          employeeAmount: line.paye,
          employerAmount: 0,
          totalAmount: line.paye,
          headcount: line.headcount,
        },
      });
    if (nhfAmounts.length)
      await tx.statutoryRemittance.create({
        data: {
          organizationId: ctx.orgId,
          runId,
          type: "NHF_MEDICAL",
          payee: NHF_EMPLOYEE_PAYEE,
          employeeAmount: nhfTotal,
          employerAmount: 0,
          totalAmount: nhfTotal,
          headcount: nhfAmounts.length,
        },
      });
    for (const [pfa, v] of byPfa)
      await tx.statutoryRemittance.create({
        data: {
          organizationId: ctx.orgId,
          runId,
          type: "PENSION",
          payee: pfa,
          employeeAmount: v.ee,
          employerAmount: v.er,
          totalAmount: totalOf([v.ee, v.er]),
          headcount: v.n,
        },
      });
    for (const c of employerCosts)
      await tx.statutoryRemittance.create({
        data: {
          organizationId: ctx.orgId,
          runId,
          type: EMPLOYER_COST_REMITTANCE_TYPE[c.field] as never,
          payee: EMPLOYER_COST_FIELDS[c.field].payee,
          employeeAmount: 0,
          employerAmount: c.total,
          totalAmount: c.total,
          headcount: c.headcount,
        },
      });
    await logAudit(
      ctx,
      {
        action: "STATUTORY_REMITTANCE_GENERATE",
        entity: "PayrollRun",
        entityId: runId,
        newValue: { paye, payeStates: payeLines.length, employeeNhf: nhfTotal, pfas: byPfa.size, employerCostTypes: employerCosts.length },
      },
      tx,
    );
  });
}

export async function listRemittances(ctx: Ctx, opts: { runId?: string; type?: string } = {}) {
  return db.statutoryRemittance.findMany({
    where: {
      organizationId: ctx.orgId,
      ...(opts.runId ? { runId: opts.runId } : {}),
      ...(opts.type ? { type: opts.type as never } : {}),
    },
    include: { run: { include: { period: true } } },
    orderBy: [{ createdAt: "desc" }, { type: "asc" }],
  });
}

/**
 * Due date, lateness and penalty of PAYE remittance lines, from the tax rule each payroll was calculated under (its filing dates are rule data).
 * A rule with no due day gives no date, and nothing is ever overdue. Pension lines and the employee NHF line are due at the end of the pay month. Other kinds of remittance get nothing.
 */
export async function remittanceTiming(
  ctx: Ctx,
  rows: ReadonlyArray<{ id: string; type: string; payee?: string; status: string; totalAmount: unknown; run: { taxRuleVersion: string | null; period: { year: number; month: number } } }>,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<Map<string, DueInfo>> {
  const out = new Map<string, DueInfo>();
  const paye = rows.filter((r) => r.type === "PAYE");
  // pension lines are due at the end of the pay month, whatever the tax rule says
  for (const r of rows.filter((x) => x.type === "PENSION"))
    out.set(r.id, remittanceDueInfo({ type: "PENSION", status: r.status, totalAmount: num(r.totalAmount as never), period: r.run.period }, null, today));
  // the employee's NHF is due at the end of the pay month whatever the tax rule says
  for (const r of rows.filter((x) => x.type === "NHF_MEDICAL" && x.payee === NHF_EMPLOYEE_PAYEE))
    out.set(r.id, remittanceDueInfo({ type: "NHF", status: r.status, totalAmount: num(r.totalAmount as never), period: r.run.period }, null, today));
  if (!paye.length) return out;
  const wanted = [...new Set(paye.map((r) => r.run.taxRuleVersion).filter((v): v is string => !!v))].map((v) => {
    const at = v.lastIndexOf("@");
    return { code: v.slice(0, at), version: v.slice(at + 1), key: v };
  });
  const rules = wanted.length ? await db.taxRule.findMany({ where: { organizationId: ctx.orgId, OR: wanted.map((w) => ({ code: w.code, version: w.version })) } }) : [];
  const timingOf = new Map<string, PayeTiming>(
    rules.map((r) => [`${r.code}@${r.version}`, { dueDay: r.payeDueDay, annualReturnMonth: r.annualReturnMonth, annualReturnDay: r.annualReturnDay, latePenaltyPct: r.latePenaltyPct === null ? null : num(r.latePenaltyPct) }]),
  );
  for (const r of paye) out.set(r.id, remittanceDueInfo({ type: r.type, status: r.status, totalAmount: num(r.totalAmount as never), period: r.run.period }, (r.run.taxRuleVersion ? timingOf.get(r.run.taxRuleVersion) : undefined) ?? null, today));
  return out;
}

/** Every remittance type with a human label — for the per-type filter/portal on the remittance page. */
export const REMITTANCE_TYPE_LABELS: Record<string, string> = {
  PAYE: "PAYE",
  PENSION: "Pension",
  ITF: "ITF",
  NSITF: "NSITF-ECA",
  NHF_MEDICAL: "NHF / Medical",
  INSURANCE: "Insurance",
  UNIFORM_KITS: "Uniform & Kits",
  RECRUITMENT_TRAINING: "Recruitment, Training & Vetting",
  LEAVE_RELIEVER: "Annual Leave Reliever",
  OUTSOURCING_LEAVE_ALLOWANCE: "Outsourcing Leave Allowance",
};

export async function markRemitted(ctx: Ctx, id: string, reference: string) {
  assertCan(ctx, "payment.manage");
  await assertNotDemo(ctx.orgId, "marking a statutory remittance as remitted");
  const r = await db.statutoryRemittance.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!r) throw new BusinessError("Remittance not found.");
  await db.statutoryRemittance.update({ where: { id }, data: { status: "PAID", reference } });
  await logAudit(ctx, {
    action: "STATUTORY_REMITTANCE_PAID",
    entity: "StatutoryRemittance",
    entityId: id,
    newValue: { reference },
  });
}
