/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): the company switch for recovering an overpayment of holiday pay from later payrolls.
 *
 * The switch is OFF by default. Only a person with the settings right changes it, always with a reason, and every real change is audited (who, when, the old and the new value, the reason). It needs hourly pay to be switched on
 * for the company. Since piece C2 the regular pay run reads it (see "what a regular payroll recovers" below): recovery takes money out of a person's pay and must not be switched on for a production company until the legal and payroll-tax
 * review of deductions from wages (item P6 of docs/legal-review/hourly-payroll-policies-review.md) is recorded. Everything is for the caller's company only.
 */
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { koboToString, subKobo, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/payroll/hourly-minimum";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { nextOpenPeriodAfter, originalPeriodEnd } from "./holiday-adjustments";
import { hourlyPayEnabled } from "./hourly-pay";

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

/** Switches the recovery of overpaid holiday pay on or off for the company, with a reason. A change that changes nothing is refused (and not audited). */
export async function setHolidayRecoveryEnabled(ctx: Ctx, enabled: boolean, reason: string) {
  assertCan(ctx, "settings.manage");
  const why = (reason ?? "").trim();
  return db.$transaction(async (tx) => {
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
  });
}

// ─────────────── Piece C2: what a regular payroll recovers ───────────────

export interface RecoveryBalance {
  adjustmentId: string;
  date: string;
  /** What is still owed before this payroll's cut: the overpayment less the cuts of the EARLIER payrolls. */
  balanceKobo: Kobo;
}

/**
 * The overpayments (approved holiday adjustments with a NEGATIVE net difference, still being recovered) that THIS regular payroll may recover from, by person, oldest holiday first. Empty when the company switch is OFF.
 * An adjustment is taken by the EARLIEST open period after the period of its latest earlier cut (or after the original period when nothing has been taken), so two open payrolls never take the same overpayment at once. The balance is what
 * is owed less the cuts of payrolls in EARLIER periods only (a payroll calculated again never counts its own cut, and a cut in a later period is worked out again when that period is). Read for ONE company.
 */
export async function loadRecoveryBalances(tx: Tx, a: { orgId: string; period: { id: string; startDate: Date }; currentRunId?: string | null }): Promise<Map<string, RecoveryBalance[]>> {
  const out = new Map<string, RecoveryBalance[]>();
  if (!(await holidayRecoveryEnabled(a.orgId, tx))) return out;
  // an adjustment already RECOVERED is still read by the payroll that holds one of its cuts, so calculating that payroll again takes the same cut again instead of dropping it
  const adjustments = await tx.holidayAdjustment.findMany({
    where: { organizationId: a.orgId, netDifference: { lt: 0 }, OR: [{ status: { in: ["APPROVED", "RECOVERING"] } }, ...(a.currentRunId ? [{ status: "RECOVERED" as const, recoveries: { some: { runId: a.currentRunId } } }] : [])] },
    orderBy: [{ holidayDate: "asc" }, { id: "asc" }],
  });
  if (!adjustments.length) return out;
  const cuts = await tx.holidayAdjustmentRecovery.findMany({ where: { organizationId: a.orgId, adjustmentId: { in: adjustments.map((x) => x.id) } }, select: { adjustmentId: true, runId: true, amount: true } });
  const runs = await tx.payrollRun.findMany({ where: { organizationId: a.orgId, id: { in: [...new Set(cuts.map((c) => c.runId))] }, status: { not: "SUPERSEDED" } }, select: { id: true, period: { select: { startDate: true, endDate: true } } } });
  const runInfo = new Map(runs.map((r) => [r.id, r.period]));
  for (const adj of adjustments) {
    const prior = cuts.filter((c) => c.adjustmentId === adj.id && c.runId !== a.currentRunId && (runInfo.get(c.runId)?.startDate ?? a.period.startDate) < a.period.startDate && runInfo.has(c.runId));
    let anchor: Date | null = null;
    for (const c of prior) {
      const end = runInfo.get(c.runId)!.endDate;
      if (!anchor || end > anchor) anchor = end;
    }
    if (!anchor) anchor = await originalPeriodEnd(tx, a.orgId, adj.originalRunId);
    if (!anchor) continue;
    const next = await nextOpenPeriodAfter(tx, a.orgId, anchor);
    if (!next || next.id !== a.period.id) continue; // not this period's turn
    const owed = subKobo(0 as Kobo, toKobo(adj.netDifference));
    const taken = sumKobo(prior.map((c) => toKobo(c.amount)));
    if (owed <= taken) continue;
    out.set(adj.employeeId, [...(out.get(adj.employeeId) ?? []), { adjustmentId: adj.id, date: iso(adj.holidayDate), balanceKobo: subKobo(owed, taken) }]);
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
    const recovered = sumKobo(all.filter((c) => liveIds.has(c.runId)).map((c) => toKobo(c.amount)));
    const owed = subKobo(0 as Kobo, toKobo(adj.netDifference));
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
