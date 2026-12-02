/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): the company switch for recovering an overpayment of holiday pay from later payrolls.
 *
 * The switch is OFF by default. Only a person with the settings right changes it, always with a reason, and every real change is audited (who, when, the old and the new value, the reason). It needs hourly pay to be switched on
 * for the company. Since piece C2 the regular pay run reads it (see "what a regular payroll recovers" below): recovery takes money out of a person's pay and must not be switched on for a production company until the legal and payroll-tax
 * review of deductions from wages (item P6 of docs/legal-review/hourly-payroll-policies-review.md) is recorded. Everything is for the caller's company only.
 */
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { koboToString, subKobo, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/payroll/hourly-minimum";
import { isIsoDate } from "@/lib/pay-rate";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { nextOpenPeriodAfter, originalPeriodEnd } from "./holiday-adjustments";
import { hourlyPayEnabled } from "./hourly-pay";
import { refuseDirectSwitchOn } from "./policy-gate";

export async function holidayRecoveryEnabled(orgId: string, client: Tx | typeof db = db): Promise<boolean> {
  const row = await client.hourlyPaySetting.findUnique({ where: { organizationId: orgId }, select: { holidayRecoveryEnabled: true } });
  return row?.holidayRecoveryEnabled ?? false;
}

/** The switch and who last changed it, when and why (a reader of payroll). */
export async function getHolidayRecoverySwitch(ctx: Ctx) {
  assertCan(ctx, "payroll.view");
  const row = await db.hourlyPaySetting.findUnique({
    where: { organizationId: ctx.orgId },
    select: { holidayRecoveryEnabled: true, holidayRecoveryChangedBy: true, holidayRecoveryChangedAt: true, holidayRecoveryReason: true },
  });
  return {
    enabled: row?.holidayRecoveryEnabled ?? false,
    changedBy: row?.holidayRecoveryChangedBy ?? null,
    changedAt: row?.holidayRecoveryChangedAt ?? null,
    reason: row?.holidayRecoveryReason ?? null,
  };
}

/** Makes the change and audits it, with its checks (hourly pay on, a reason, a real change). NO activation gate: the callers are `setHolidayRecoveryEnabled` (which applies it) and the approval of an activation request (piece G2), which has checked it itself. */
export async function applyHolidayRecoveryEnabled(ctx: Ctx, tx: Tx, enabled: boolean, reason: string) {
  const why = (reason ?? "").trim();
  if (!(await hourlyPayEnabled(ctx.orgId, tx))) throw new BusinessError("Hourly pay is not switched on for this company. A company administrator can switch it on.");
  if (why.length < 3) throw new BusinessError("Give a reason for switching the recovery of overpaid holiday pay on or off.");
  const current = await holidayRecoveryEnabled(ctx.orgId, tx);
  if (current === enabled) throw new BusinessError(`The recovery of overpaid holiday pay is already ${enabled ? "on" : "off"}.`);
  const row = await tx.hourlyPaySetting.update({
    where: { organizationId: ctx.orgId },
    data: { holidayRecoveryEnabled: enabled, holidayRecoveryChangedBy: ctx.name, holidayRecoveryChangedByUserId: ctx.userId, holidayRecoveryChangedAt: new Date(), holidayRecoveryReason: why },
  });
  await logAudit(ctx, { action: "HOLIDAY_RECOVERY_SWITCH", entity: "HourlyPaySetting", entityId: row.id, oldValue: { enabled: current }, newValue: { enabled }, reason: why }, tx);
  return row;
}

/**
 * Switches the recovery of overpaid holiday pay on or off for the company, with a reason. A change that changes nothing is refused (and not audited).
 * In a PRODUCTION company it can only be switched ON through an activation request that a second person approves, and only while the review of P6 is recorded as approved as built (legal governance, piece G2); switching it off is always allowed.
 */
export async function setHolidayRecoveryEnabled(ctx: Ctx, enabled: boolean, reason: string) {
  assertCan(ctx, "settings.manage");
  return db.$transaction(async (tx) => {
    if (enabled) await refuseDirectSwitchOn(ctx.orgId, "HOLIDAY_RECOVERY_ON", tx);
    return applyHolidayRecoveryEnabled(ctx, tx, enabled, reason);
  });
}

// ─────────────── Piece C2: what a regular payroll recovers ───────────────

export interface RecoveryBalance {
  adjustmentId: string;
  date: string;
  /** What is still owed before this payroll's cut: the overpayment less the cuts of the EARLIER payrolls. */
  balanceKobo: Kobo;
  /** The date the person was told about the recovery (YYYY-MM-DD), when it has been recorded. */
  noticeGivenOn: string | null;
}

/**
 * The overpayments (approved holiday adjustments with a NEGATIVE net difference, still being recovered) that THIS regular payroll may recover from, by person, oldest holiday first. Empty when the company switch is OFF.
 * An adjustment is taken by the EARLIEST open period after the period of its latest earlier cut (or after the original period when nothing has been taken), so two open payrolls never take the same overpayment at once. The balance is what
 * is owed less the cuts of payrolls in EARLIER periods only (a payroll calculated again never counts its own cut, and a cut in a later period is worked out again when that period is). Read for ONE company.
 */
export async function loadRecoveryBalances(tx: Tx, a: { orgId: string; period: { id: string; startDate: Date }; currentRunId?: string | null }): Promise<Map<string, RecoveryBalance[]>> {
  const out = new Map<string, RecoveryBalance[]>();
  if (!(await holidayRecoveryEnabled(a.orgId, tx))) return out;
  // an adjustment already RECOVERED or WAIVED is still read by the payroll that holds one of its cuts, so calculating that payroll again takes the same cut again instead of dropping it (a waiver only gives up what was still owed)
  const adjustments = await tx.holidayAdjustment.findMany({
    where: { organizationId: a.orgId, netDifference: { lt: 0 }, OR: [{ status: { in: ["APPROVED", "RECOVERING"] } }, ...(a.currentRunId ? [{ status: { in: ["RECOVERED", "WAIVED"] as ("RECOVERED" | "WAIVED")[] }, recoveries: { some: { runId: a.currentRunId } } }] : [])] },
    orderBy: [{ holidayDate: "asc" }, { id: "asc" }],
  });
  if (!adjustments.length) return out;
  const cuts = await tx.holidayAdjustmentRecovery.findMany({ where: { organizationId: a.orgId, adjustmentId: { in: adjustments.map((x) => x.id) } }, select: { adjustmentId: true, runId: true, amount: true } });
  const runs = await tx.payrollRun.findMany({ where: { organizationId: a.orgId, id: { in: [...new Set(cuts.map((c) => c.runId))] }, status: { not: "SUPERSEDED" } }, select: { id: true, period: { select: { startDate: true, endDate: true } } } });
  const runInfo = new Map(runs.map((r) => [r.id, r.period]));
  for (const adj of adjustments) {
    // earlier cuts: those of payrolls in EARLIER periods, and any taken by an exit settlement (the person has left)
    const prior = cuts.filter((c) => c.adjustmentId === adj.id && c.runId !== a.currentRunId && (isSettlementCut(c.runId) || ((runInfo.get(c.runId)?.startDate ?? a.period.startDate) < a.period.startDate && runInfo.has(c.runId))));
    let anchor: Date | null = null;
    for (const c of prior) {
      const end = runInfo.get(c.runId)?.endDate;
      if (end && (!anchor || end > anchor)) anchor = end;
    }
    if (!anchor) anchor = await originalPeriodEnd(tx, a.orgId, adj.originalRunId);
    if (!anchor) continue;
    const next = await nextOpenPeriodAfter(tx, a.orgId, anchor);
    if (!next || next.id !== a.period.id) continue; // not this period's turn
    const owed = subKobo(0 as Kobo, toKobo(adj.netDifference));
    const taken = sumKobo(prior.map((c) => toKobo(c.amount)));
    if (owed <= taken) continue;
    out.set(adj.employeeId, [...(out.get(adj.employeeId) ?? []), { adjustmentId: adj.id, date: iso(adj.holidayDate), balanceKobo: subKobo(owed, taken), noticeGivenOn: adj.noticeGivenOn ? iso(adj.noticeGivenOn) : null }]);
  }
  return out;
}

export interface SavedCut {
  employeeId: string;
  adjustmentId: string;
  date: string;
  takenKobo: Kobo;
  /** The balance after this payroll's cut. */
  balanceAfterKobo: Kobo;
}

/**
 * Saves what a regular payroll took, in the same transaction as the payroll: this run's earlier cuts are replaced (so calculating again never adds), each cut is linked to the run and the person's record, the adjustments' status follows what has
 * been taken across ALL payrolls (approved, recovering or recovered), and every new or changed cut, and every change of status, is audited with ids and numbers only. A calculation that takes the same cut again is not audited twice.
 */
export async function saveRecoveryCuts(ctx: Ctx, tx: Tx, runId: string, recordIdOf: ReadonlyMap<string, string>, planned: readonly SavedCut[]): Promise<void> {
  const before = await tx.holidayAdjustmentRecovery.findMany({ where: { organizationId: ctx.orgId, runId } });
  if (!before.length && !planned.length) return;
  await tx.holidayAdjustmentRecovery.deleteMany({ where: { organizationId: ctx.orgId, runId } });
  const was = new Map(before.map((b) => [b.adjustmentId, toKobo(b.amount)]));
  for (const c of planned) {
    if (c.takenKobo <= 0) continue;
    await tx.holidayAdjustmentRecovery.create({ data: { organizationId: ctx.orgId, adjustmentId: c.adjustmentId, employeeId: c.employeeId, runId, recordId: recordIdOf.get(c.employeeId) ?? null, amount: koboToString(c.takenKobo), balanceAfter: koboToString(c.balanceAfterKobo) } });
    if (was.get(c.adjustmentId) !== c.takenKobo)
      await logAudit(ctx, { action: "HOLIDAY_RECOVERY_CUT", entity: "HolidayAdjustment", entityId: c.adjustmentId, newValue: { employeeId: c.employeeId, holiday: c.date, runId, amount: koboToString(c.takenKobo), balanceAfter: koboToString(c.balanceAfterKobo) } }, tx);
  }
  const affected = [...new Set([...before.map((b) => b.adjustmentId), ...planned.filter((c) => c.takenKobo > 0).map((c) => c.adjustmentId)])];
  for (const id of affected) {
    const adj = await tx.holidayAdjustment.findFirst({ where: { id, organizationId: ctx.orgId } });
    if (!adj || adj.netDifference === null) continue;
    const all = await tx.holidayAdjustmentRecovery.findMany({ where: { organizationId: ctx.orgId, adjustmentId: id }, select: { runId: true, amount: true } });
    const live = await tx.payrollRun.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(all.map((c) => c.runId))] }, status: { not: "SUPERSEDED" } }, select: { id: true } });
    const liveIds = new Set(live.map((r) => r.id));
    const recovered = sumKobo(all.filter((c) => isSettlementCut(c.runId) || liveIds.has(c.runId)).map((c) => toKobo(c.amount)));
    const owed = subKobo(0 as Kobo, toKobo(adj.netDifference));
    if (adj.status === "WAIVED") continue; // a waiver is a decision: what the payrolls take or give back never changes it
    const status = recovered <= 0 ? "APPROVED" : recovered >= owed ? "RECOVERED" : "RECOVERING";
    if (status === adj.status) continue;
    await tx.holidayAdjustment.update({ where: { id }, data: { status } });
    await logAudit(ctx, { action: status === "RECOVERED" ? "HOLIDAY_RECOVERY_COMPLETED" : "HOLIDAY_RECOVERY_STATUS", entity: "HolidayAdjustment", entityId: id, oldValue: { status: adj.status }, newValue: { status, recovered: koboToString(recovered), owed: koboToString(owed) } }, tx);
  }
}

/** The finding that says what was taken and what is still owed (raised in every payroll while a balance remains, so Payroll never has to remember it). */
export function recoveryFinding(a: { employeeId: string; label: string; date: string; takenKobo: Kobo; balanceAfterKobo: Kobo; limitedBy: string; periodName: string }) {
  const why = a.limitedBy === "CAP" ? "the cap on deductions" : a.limitedBy === "NET_PAY" ? "the pay left after PAYE, pension and other deductions" : "";
  return {
    employeeId: a.employeeId,
    category: "DEDUCTIONS",
    severity: "WARNING" as const,
    code: "HOLIDAY_RECOVERY_BALANCE",
    message: `${a.label}: ${a.takenKobo > 0 ? `NGN ${naira(a.takenKobo)} recovered in ${a.periodName}` : `nothing could be recovered in ${a.periodName}`}${why ? ` (limited by ${why})` : ""} from the overpayment for the public holiday on ${a.date}; NGN ${naira(a.balanceAfterKobo)} is still owed and is carried to the next payroll.`,
  };
}

/** The finding for a person who has an overpayment to recover but no pay in this payroll. */
export function recoveryNoPayFinding(a: { employeeId: string; label: string; date: string; balanceKobo: Kobo; periodName: string }) {
  return {
    employeeId: a.employeeId,
    category: "DEDUCTIONS",
    severity: "WARNING" as const,
    code: "HOLIDAY_RECOVERY_BALANCE",
    message: `${a.label} has no pay in ${a.periodName}, so nothing was recovered from the overpayment for the public holiday on ${a.date}; NGN ${naira(a.balanceKobo)} is still owed.`,
  };
}

// ─────────────── Piece C3: what is still owed, waiving it, and the notice ───────────────

/** A cut taken by an exit settlement (not by a payroll run) is recorded against the run id "settlement:<settlement id>". */
export const isSettlementCut = (runId: string) => runId.startsWith("settlement:");

/** What an overpayment amounts to, what has been taken so far (by payrolls that stand and by an exit settlement) and what is still owed, in whole kobo. Zero owed for an adjustment with no overpayment. Read for ONE company. */
export async function holidayRecoveryBalance(tx: Tx, orgId: string, adj: { id: string; netDifference: unknown }): Promise<{ owed: Kobo; recovered: Kobo; balance: Kobo }> {
  const net = adj.netDifference === null || adj.netDifference === undefined ? (0 as Kobo) : toKobo(adj.netDifference);
  const owed = net < 0 ? subKobo(0 as Kobo, net) : (0 as Kobo);
  const cuts = await tx.holidayAdjustmentRecovery.findMany({ where: { organizationId: orgId, adjustmentId: adj.id }, select: { runId: true, amount: true } });
  const runs = await tx.payrollRun.findMany({ where: { organizationId: orgId, id: { in: [...new Set(cuts.filter((c) => !isSettlementCut(c.runId)).map((c) => c.runId))] }, status: { not: "SUPERSEDED" } }, select: { id: true } });
  const live = new Set(runs.map((r) => r.id));
  const recovered = sumKobo(cuts.filter((c) => isSettlementCut(c.runId) || live.has(c.runId)).map((c) => toKobo(c.amount)));
  return { owed, recovered, balance: owed > recovered ? subKobo(owed, recovered) : (0 as Kobo) };
}

/**
 * The company decides NOT to recover the balance still owed on an overpayment. A separate approval: a person with the payroll approval right who is NEVER the person who reviewed the adjustment and NEVER the person it is about, with a reason that
 * is kept on the record and never in the audit log (which holds ids and numbers only). Only an overpayment that is approved or being recovered, with a balance still owed, can be waived. What was already taken stays taken; the late shift stays
 * settled by the adjustment (never paid again). The decision is final.
 */
export async function waiveHolidayRecovery(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "payroll.inputs.approve");
  const adj = await db.holidayAdjustment.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!adj) throw new BusinessError("Holiday adjustment not found.");
  if (adj.reviewedByUserId === ctx.userId) throw new BusinessError("You reviewed this adjustment: someone else has to approve waiving its balance.");
  if (ctx.employeeId && ctx.employeeId === adj.employeeId) throw new BusinessError("This is your own pay: someone else has to approve waiving it.");
  const why = (reason ?? "").trim();
  if (why.length < 3) throw new BusinessError("Give a reason for waiving the balance.");
  return db.$transaction(async (tx) => {
    const { balance } = await holidayRecoveryBalance(tx, ctx.orgId, adj);
    if (!["APPROVED", "RECOVERING"].includes(adj.status) || balance <= 0) throw new BusinessError("Only an approved overpayment, or one being recovered, with a balance still owed, can be waived.");
    const updated = await tx.holidayAdjustment.update({ where: { id }, data: { status: "WAIVED", waivedBy: ctx.name, waivedByUserId: ctx.userId, waivedAt: new Date(), waivedAmount: koboToString(balance), waiveNote: why } });
    await logAudit(ctx, { action: "HOLIDAY_RECOVERY_WAIVED", entity: "HolidayAdjustment", entityId: id, oldValue: { status: adj.status }, newValue: { employeeId: adj.employeeId, holiday: iso(adj.holidayDate), status: "WAIVED", amount: koboToString(balance) } }, tx);
    return updated;
  });
}

/** Records the date the person was told about the recovery of an overpayment (shown on the payslip's Recovery line once filled; it blocks nothing). Needs the payroll right; the date is not in the future and can be corrected. */
export async function recordRecoveryNotice(ctx: Ctx, id: string, date: string) {
  assertCan(ctx, "payroll.run");
  const text = (date ?? "").trim();
  if (!isIsoDate(text)) throw new BusinessError("Enter the date as YYYY-MM-DD.");
  if (text > iso(new Date())) throw new BusinessError("The date the person was told cannot be in the future.");
  const adj = await db.holidayAdjustment.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!adj) throw new BusinessError("Holiday adjustment not found.");
  if (!["APPROVED", "RECOVERING"].includes(adj.status) || adj.netDifference === null || toKobo(adj.netDifference) >= 0) throw new BusinessError("There is no overpayment being recovered on this adjustment, so there is no notice to record.");
  return db.$transaction(async (tx) => {
    const updated = await tx.holidayAdjustment.update({ where: { id }, data: { noticeGivenOn: d(text) } });
    await logAudit(ctx, { action: "HOLIDAY_RECOVERY_NOTICE", entity: "HolidayAdjustment", entityId: id, oldValue: { noticeGivenOn: adj.noticeGivenOn ? iso(adj.noticeGivenOn) : null }, newValue: { employeeId: adj.employeeId, noticeGivenOn: text } }, tx);
    return updated;
  });
}
