/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): the company switch for recovering an overpayment of holiday pay from later payrolls.
 *
 * The switch is OFF by default. Only a person with the settings right changes it, always with a reason, and every real change is audited (who, when, the old and the new value, the reason). It needs hourly pay to be switched on
 * for the company. NOTHING in the pay run reads it yet (piece C2): recovery takes money out of a person's pay and must not be switched on for a production company until the legal and payroll-tax review of deductions from wages
 * (item P6 of docs/legal-review/hourly-payroll-policies-review.md) is recorded. Everything is for the caller's company only.
 */
import type { Ctx } from "@/lib/auth/context";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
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
