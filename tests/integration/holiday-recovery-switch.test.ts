import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { setHourlyPayEnabled } from "@/server/services/hourly-pay";
import { createEmployee } from "@/server/services/employees";
import { getHolidayRecoverySwitch, holidayRecoveryEnabled, setHolidayRecoveryEnabled } from "@/server/services/holiday-recovery";
import { isolatedOrg } from "../helpers";

/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): the company switch for recovering an overpayment of holiday pay is OFF by default and is changed only
 * by someone with the settings right, with a reason, audited (who, when, old and new value). Nothing in the pay run reads it yet. Also the new records: a recovery cut is unique for each adjustment and payroll run, and the two new statuses
 * can be stored. Every company here is its own invented one, so nothing is shared with other tests.
 */
async function world() {
  const t = await isolatedOrg();
  const admin = t.ctx("COMPANY_ADMIN", null, 1);
  const payroll = t.ctx("PAYROLL_ADMIN", null, 2);
  const auditor = t.ctx("AUDITOR", null, 3);
  const hr = t.ctx("HR_ADMIN");
  return { t, admin, payroll, auditor, hr };
}

describe("the recovery switch", () => {
  it("is OFF by default, for a company with no hourly pay setting at all and for one that has switched hourly pay on", async () => {
    const w = await world();
    expect(await holidayRecoveryEnabled(w.t.org.id)).toBe(false);
    await setHourlyPayEnabled(w.admin, true);
    expect(await holidayRecoveryEnabled(w.t.org.id)).toBe(false);
    expect(await getHolidayRecoverySwitch(w.payroll)).toMatchObject({ enabled: false, changedBy: null, changedAt: null, reason: null });
  });

  it("is switched on by a company administrator with a reason: who, when and why are kept, and the audit log holds the old and new value and the reason; the hourly pay switch itself is untouched", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    const before = await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: w.t.org.id } });
    await setHolidayRecoveryEnabled(w.admin, true, "Legal review recorded, reference P6-2026");
    expect(await holidayRecoveryEnabled(w.t.org.id)).toBe(true);
    const after = await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: w.t.org.id } });
    expect([after.holidayRecoveryChangedBy, after.holidayRecoveryChangedByUserId, after.holidayRecoveryReason]).toEqual([w.admin.name, w.admin.userId, "Legal review recorded, reference P6-2026"]);
    expect(after.holidayRecoveryChangedAt).toBeInstanceOf(Date);
    expect([after.enabled, after.changedBy, after.changedByUserId]).toEqual([before.enabled, before.changedBy, before.changedByUserId]); // the hourly switch is as it was
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "HOLIDAY_RECOVERY_SWITCH" } });
    expect(audit).toHaveLength(1);
    expect([audit[0].oldValue, audit[0].newValue, audit[0].reason, audit[0].userId]).toEqual([{ enabled: false }, { enabled: true }, "Legal review recorded, reference P6-2026", w.admin.userId]);
    // and it can be switched off again, again with a reason
    await setHolidayRecoveryEnabled(w.admin, false, "Pausing while the adviser reviews the notice wording");
    expect(await holidayRecoveryEnabled(w.t.org.id)).toBe(false);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "HOLIDAY_RECOVERY_SWITCH" } })).toBe(2);
  });

  it("needs a reason, needs hourly pay to be on, and refuses a change that changes nothing", async () => {
    const w = await world();
    await expect(setHolidayRecoveryEnabled(w.admin, true, "A good reason")).rejects.toThrow(/Hourly pay is not switched on/);
    await setHourlyPayEnabled(w.admin, true);
    await expect(setHolidayRecoveryEnabled(w.admin, true, "")).rejects.toThrow(/reason/i);
    await expect(setHolidayRecoveryEnabled(w.admin, true, "ok")).rejects.toThrow(/reason/i); // two letters is not a reason
    await expect(setHolidayRecoveryEnabled(w.admin, false, "Switching off what is already off")).rejects.toThrow(/already/);
    await setHolidayRecoveryEnabled(w.admin, true, "A good reason");
    await expect(setHolidayRecoveryEnabled(w.admin, true, "Switching on what is already on")).rejects.toThrow(/already/);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "HOLIDAY_RECOVERY_SWITCH" } })).toBe(1); // only the real change is audited
  });

  it("is for people with the settings right only: the payroll officer and the auditor are refused, and neither changes anything", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await expect(setHolidayRecoveryEnabled(w.payroll, true, "A good reason")).rejects.toThrow(/permission/);
    await expect(setHolidayRecoveryEnabled(w.auditor, true, "A good reason")).rejects.toThrow(/permission/);
    expect(await holidayRecoveryEnabled(w.t.org.id)).toBe(false);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "HOLIDAY_RECOVERY_SWITCH" } })).toBe(0);
    // a reader of payroll can see it
    expect((await getHolidayRecoverySwitch(w.payroll)).enabled).toBe(false);
  });

  it("belongs to one company: switching it on in one leaves another company's switch off", async () => {
    const a = await world();
    const b = await world();
    await setHourlyPayEnabled(a.admin, true);
    await setHourlyPayEnabled(b.admin, true);
    await setHolidayRecoveryEnabled(a.admin, true, "A good reason");
    expect(await holidayRecoveryEnabled(a.t.org.id)).toBe(true);
    expect(await holidayRecoveryEnabled(b.t.org.id)).toBe(false);
    expect((await getHolidayRecoverySwitch(b.payroll)).enabled).toBe(false);
  });
});

describe("the new records", () => {
  it("a recovery cut is unique for each adjustment and payroll run (a payroll calculated again replaces its cut, never adds), and the recovering and recovered statuses can be stored", async () => {
    const w = await world();
    const emp = await createEmployee(w.hr, { firstName: "Rec", lastName: "Person", employmentDate: "2026-01-01", categoryId: w.t.guardId } as never);
    const adj = await db.holidayAdjustment.create({
      data: {
        organizationId: w.t.org.id, employeeId: emp.id, holidayDate: new Date("2071-03-13T00:00:00Z"), timeEntryId: "te", shiftApprovedBy: "x", shiftApprovedByUserId: "x", shiftApprovedAt: new Date(), originalRunId: "run0", originalLineId: "line0",
        originalClassification: "HOLIDAY_NOT_WORKED", originalPaid: "8000", workedMinutes: 120, correctedEntitlement: "4000", netDifference: "-4000", status: "RECOVERING",
      },
    });
    expect(adj.status).toBe("RECOVERING");
    await db.holidayAdjustmentRecovery.create({ data: { organizationId: w.t.org.id, adjustmentId: adj.id, employeeId: emp.id, runId: "run1", amount: "1500", balanceAfter: "2500" } });
    await expect(db.holidayAdjustmentRecovery.create({ data: { organizationId: w.t.org.id, adjustmentId: adj.id, employeeId: emp.id, runId: "run1", amount: "1500", balanceAfter: "2500" } })).rejects.toThrow(/Unique constraint/);
    await db.holidayAdjustmentRecovery.create({ data: { organizationId: w.t.org.id, adjustmentId: adj.id, employeeId: emp.id, runId: "run2", amount: "2500", balanceAfter: "0" } }); // another payroll is another cut
    const done = await db.holidayAdjustment.update({ where: { id: adj.id }, data: { status: "RECOVERED", noticeGivenOn: new Date("2071-04-01T00:00:00Z") } });
    expect([done.status, done.noticeGivenOn?.toISOString().slice(0, 10)]).toEqual(["RECOVERED", "2071-04-01"]);
    expect(await db.holidayAdjustmentRecovery.count({ where: { adjustmentId: adj.id } })).toBe(2);
  });
});
