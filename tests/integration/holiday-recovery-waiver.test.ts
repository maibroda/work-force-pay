import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { createEmployee } from "@/server/services/employees";
import { heldShiftDays, listHolidayAdjustments } from "@/server/services/holiday-adjustments";
import { recordRecoveryNotice, waiveHolidayRecovery } from "@/server/services/holiday-recovery";
import { approveExit, initiateExit } from "@/server/services/hr";
import { addHolidayRecovery, getSettlement, prepareSettlement, releaseSettlement, removeManualLine } from "@/server/services/settlements";
import { another, isolatedOrg } from "../helpers";

/**
 * Hourly pay, the late-holiday adjustment, PIECE C3 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): (1) the balance still owed on an overpayment can be WAIVED by a separate approval (not the person who
 * reviewed the adjustment, not the person it is about) with a reason kept on the record and never in the audit log; (2) the date the person was told about the recovery can be recorded; (3) a leaver's balance is OFFERED to the exit settlement
 * as a manual deduction line for the settlement's own preparer and approver to keep or remove, and becomes recovered when the settlement is released. Every company here is its own invented one. The overpayment is 4,000.00: a guard was paid 8,000.00 for a
 * holiday not worked, then worked 2 hours of it (worth 4,000.00).
 */
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const reviewer = t.ctx("PAYROLL_ADMIN", null, 1); // reviewed the adjustment
  const approver = t.ctx("FINANCE", null, 2); // a different person with the payroll approval right
  const fin = t.ctx("FINANCE", null, 3);
  const auditor = t.ctx("AUDITOR", null, 4);
  const emp = await createEmployee(hr, { firstName: "Over", lastName: "Paid", employmentDate: "2020-07-01", categoryId: t.officeId } as never);
  const person = t.ctx("PAYROLL_ADMIN", emp.id, 5); // the person themselves, who holds the payroll right
  await db.hourlyPaySetting.create({ data: { organizationId: t.org.id, enabled: true, changedBy: "t", changedByUserId: "t" } });
  let day = 12;
  /** An overpayment of 4,000.00, approved by `reviewer` (a different holiday each time, so one person can have several). */
  const adjustment = (data: Record<string, unknown> = {}) => {
    day += 1;
    return db.holidayAdjustment.create({
      data: {
        organizationId: t.org.id, employeeId: emp.id, holidayDate: d(`2071-03-${day}`), timeEntryId: "te", shiftApprovedBy: "Sam Supervisor", shiftApprovedByUserId: "sup-user", shiftApprovedAt: new Date(), originalRunId: "run0", originalLineId: "line0",
        originalClassification: "HOLIDAY_NOT_WORKED", originalPaid: "8000", workedMinutes: 120, correctedEntitlement: "4000", netDifference: "-4000", status: "APPROVED", reviewedBy: reviewer.name, reviewedByUserId: reviewer.userId, reviewedAt: new Date(), ...data,
      } as never,
    });
  };
  /** A payroll run of this company that holds a cut of 2,666.40 towards the adjustment (so 1,333.60 is still owed). */
  const partlyRecovered = async (adjustmentId: string) => {
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "Test period", year: 2090, month: 1, startDate: d("2090-01-01"), endDate: d("2090-01-31"), status: "OPEN" } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, type: "REGULAR", status: "CALCULATED" } });
    await db.holidayAdjustmentRecovery.create({ data: { organizationId: t.org.id, adjustmentId, employeeId: emp.id, runId: run.id, amount: "2666.40", balanceAfter: "1333.60" } });
    await db.holidayAdjustment.update({ where: { id: adjustmentId }, data: { status: "RECOVERING" } });
    return run;
  };
  const audit = (action: string, entityId: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action, entityId } });
  return { t, hr, reviewer, approver, fin, auditor, emp, person, adjustment, partlyRecovered, audit };
}

describe("waiving the balance of an overpayment", () => {
  it("a different approver waives the whole balance with a reason: the adjustment is WAIVED with who, when, how much and why; the audit log holds ids and numbers only; the list shows nothing owed; the late shift stays held", async () => {
    const w = await world();
    const adj = await w.adjustment();
    const done = await waiveHolidayRecovery(w.approver, adj.id, "SECRET-WAIVE the company chose not to recover from this guard");
    expect([done.status, done.waivedBy, done.waivedByUserId, num(done.waivedAmount)]).toEqual(["WAIVED", w.approver.name, w.approver.userId, 4_000]);
    expect(done.waivedAt).toBeInstanceOf(Date);
    expect(done.waiveNote).toContain("SECRET-WAIVE");
    const rows = await w.audit("HOLIDAY_RECOVERY_WAIVED", adj.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toMatchObject({ employeeId: w.emp.id, amount: "4000.00", status: "WAIVED" });
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|company chose|guard/i);
    expect(rows[0].reason).toBeNull();
    const listed = (await listHolidayAdjustments(w.approver, { status: "WAIVED" })).find((a) => a.id === adj.id)!;
    expect([num(listed.stillOwed), num(listed.recovered)]).toEqual([0, 0]);
    expect((await heldShiftDays(db, w.t.org.id, d("2071-03-01"), d("2071-03-31"))).some((h) => h.employeeId === w.emp.id && h.status === "WAIVED")).toBe(true);
  });

  it("waives only the balance still owed when part has been recovered (owed 4,000.00, 2,666.40 taken: waives 1,333.60) and leaves the cut as it is", async () => {
    const w = await world();
    const adj = await w.adjustment();
    await w.partlyRecovered(adj.id);
    const done = await waiveHolidayRecovery(w.approver, adj.id, "Not worth chasing the rest");
    expect([done.status, num(done.waivedAmount)]).toEqual(["WAIVED", 1_333.6]);
    expect(await db.holidayAdjustmentRecovery.count({ where: { adjustmentId: adj.id } })).toBe(1);
    const listed = (await listHolidayAdjustments(w.approver, { status: "WAIVED" })).find((a) => a.id === adj.id)!;
    expect([num(listed.recovered), num(listed.stillOwed)]).toEqual([2_666.4, 0]);
  });

  it("is refused for the person who reviewed the adjustment, for the person it is about, for someone without the payroll approval right, and without a reason; nothing changes", async () => {
    const w = await world();
    const adj = await w.adjustment();
    await expect(waiveHolidayRecovery(w.reviewer, adj.id, "A good reason")).rejects.toThrow(/reviewed this adjustment/);
    await expect(waiveHolidayRecovery(w.person, adj.id, "A good reason")).rejects.toThrow(/your own pay/);
    await expect(waiveHolidayRecovery(w.auditor, adj.id, "A good reason")).rejects.toThrow(/permission/);
    await expect(waiveHolidayRecovery(w.approver, adj.id, "")).rejects.toThrow(/reason/i);
    await expect(waiveHolidayRecovery(w.approver, adj.id, "no")).rejects.toThrow(/reason/i);
    const same = await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
    expect([same.status, same.waivedBy]).toEqual(["APPROVED", null]);
    expect(await w.audit("HOLIDAY_RECOVERY_WAIVED", adj.id)).toHaveLength(0);
  });

  it("only an overpayment with a balance can be waived: not one waiting for review, rejected, recovered, already waived, a positive one, or another company's", async () => {
    const w = await world();
    const proposed = await w.adjustment({ status: "PROPOSED", reviewedBy: null, reviewedByUserId: null, reviewedAt: null });
    const rejected = await w.adjustment({ status: "REJECTED" });
    const recovered = await w.adjustment({ status: "RECOVERED" });
    const positive = await w.adjustment({ netDifference: "4000", correctedEntitlement: "12000" });
    const again = await w.adjustment();
    await waiveHolidayRecovery(w.approver, again.id, "A good reason");
    for (const x of [proposed, rejected, recovered, positive, again]) await expect(waiveHolidayRecovery(w.approver, x.id, "A good reason")).rejects.toThrow(/waive|owed|overpayment/i);
    const other = await world();
    await expect(waiveHolidayRecovery(other.approver, (await w.adjustment()).id, "A good reason")).rejects.toThrow(/not found/i);
  });
});

describe("recording the date the person was told", () => {
  it("is stored with who told it, audited with the date, can be corrected, and is refused for a date in the future, a bad date, an adjustment with no overpayment to recover, or someone without the right", async () => {
    const w = await world();
    const adj = await w.adjustment();
    await recordRecoveryNotice(w.reviewer, adj.id, "2026-04-01");
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).noticeGivenOn?.toISOString().slice(0, 10)).toBe("2026-04-01");
    const rows = await w.audit("HOLIDAY_RECOVERY_NOTICE", adj.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toMatchObject({ employeeId: w.emp.id, noticeGivenOn: "2026-04-01" });
    await recordRecoveryNotice(w.reviewer, adj.id, "2026-04-02"); // corrected
    expect((await w.audit("HOLIDAY_RECOVERY_NOTICE", adj.id))).toHaveLength(2);
    await expect(recordRecoveryNotice(w.reviewer, adj.id, "2999-01-01")).rejects.toThrow(/future/i);
    await expect(recordRecoveryNotice(w.reviewer, adj.id, "tomorrow")).rejects.toThrow(/date/i);
    await expect(recordRecoveryNotice(w.auditor, adj.id, "2026-04-01")).rejects.toThrow(/permission/);
    const positive = await w.adjustment({ netDifference: "4000", correctedEntitlement: "12000" });
    await expect(recordRecoveryNotice(w.reviewer, positive.id, "2026-04-01")).rejects.toThrow(/overpayment/i);
  });
});

describe("a leaver's balance and the exit settlement", () => {
  async function settlementWorld(recovery: boolean) {
    const w = await world();
    await db.hourlyPaySetting.update({ where: { organizationId: w.t.org.id }, data: { holidayRecoveryEnabled: recovery } });
    await db.employeePayRate.create({ data: { organizationId: w.t.org.id, employeeId: w.emp.id, monthlyGross: 300000, reason: "Test", approvedBy: "Test", effectiveFrom: d("2026-01-01") } });
    const exit = await initiateExit(w.hr, { employeeId: w.emp.id, exitType: "RESIGNATION", noticeDate: "2071-03-21", lastWorkingDate: "2071-03-31", reason: "Better offer elsewhere", reasonCategory: "BETTER_PAY" });
    await approveExit(another(w.hr), exit.id);
    const prep = w.t.ctx("PAYROLL_ADMIN", null, 6);
    const s = await prepareSettlement(prep, exit.id);
    const period = await db.payrollPeriod.create({ data: { organizationId: w.t.org.id, name: "March 2071", year: 2071, month: 3, startDate: d("2071-03-01"), endDate: d("2071-03-31"), status: "OPEN" } });
    return { ...w, prep, s, period };
  }

  it("with the recovery switch OFF the balance is not offered; with it ON one manual Recovery deduction line is added for the whole balance, linked to the adjustment, audited, and a second click adds nothing", async () => {
    const off = await settlementWorld(false);
    await off.adjustment();
    await expect(addHolidayRecovery(off.prep, off.s.id)).rejects.toThrow(/not switched on/i);
    const w = await settlementWorld(true);
    const adj = await w.adjustment();
    const lines = await addHolidayRecovery(w.prep, w.s.id);
    expect(lines).toHaveLength(1);
    expect([lines[0].kind, lines[0].code, num(lines[0].amount), lines[0].manual, lines[0].holidayAdjustmentId, lines[0].taxable]).toEqual(["DEDUCTION", "RECOVERY", 4_000, true, adj.id, false]);
    const rows = await w.audit("SETTLEMENT_HOLIDAY_RECOVERY", w.s.id);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].newValue)).toContain(adj.id);
    await expect(addHolidayRecovery(w.prep, w.s.id)).rejects.toThrow(/already/i);
    // the preparer can still take it off (the settlement's own decision), which leaves the adjustment open
    await removeManualLine(w.prep, lines[0].id);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("APPROVED");
  });

  it("offers only the part still owed (4,000.00 less 2,666.40 taken is 1,333.60), and nothing when there is no overpayment to recover", async () => {
    const w = await settlementWorld(true);
    await expect(addHolidayRecovery(w.prep, w.s.id)).rejects.toThrow(/no overpaid|nothing/i);
    const adj = await w.adjustment();
    await w.partlyRecovered(adj.id);
    // the settlement screen is offered the balance still owed (and nothing once it is on the settlement, or while the switch is off)
    expect((await getSettlement(w.prep, w.s.id))!.owingHoliday).toEqual([{ id: adj.id, date: "2071-03-13", balance: 1_333.6 }]);
    const lines = await addHolidayRecovery(w.prep, w.s.id);
    expect(num(lines[0].amount)).toBe(1_333.6);
    expect((await getSettlement(w.prep, w.s.id))!.owingHoliday).toEqual([]);
    await db.hourlyPaySetting.update({ where: { organizationId: w.t.org.id }, data: { holidayRecoveryEnabled: false } });
    await removeManualLine(w.prep, lines[0].id);
    expect((await getSettlement(w.prep, w.s.id))!.owingHoliday).toEqual([]);
  });

  it("when the settlement is released the line becomes a Recovery deduction in the payroll period, a cut is recorded against the settlement, the adjustment is RECOVERED, and it is audited; the late shift stays held", async () => {
    const w = await settlementWorld(true);
    const adj = await w.adjustment();
    await addHolidayRecovery(w.prep, w.s.id);
    await db.exitSettlement.update({ where: { id: w.s.id }, data: { status: "APPROVED" } });
    await releaseSettlement(w.fin, w.s.id, w.period.id);
    // the policy may add its own Recovery deductions (a notice shortfall): find the one for the overpaid holiday pay
    const ded = await db.deduction.findFirstOrThrow({ where: { organizationId: w.t.org.id, employeeId: w.emp.id, deductionType: "RECOVERY", periodId: w.period.id, reason: { startsWith: "Overpaid holiday pay" } } });
    expect([num(ded.amount), ded.authorityReference, ded.status]).toEqual([4_000, w.s.settlementNumber, "APPROVED"]);
    const done = await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
    expect(done.status).toBe("RECOVERED");
    const cuts = await db.holidayAdjustmentRecovery.findMany({ where: { adjustmentId: adj.id } });
    expect(cuts).toHaveLength(1);
    expect([cuts[0].runId, num(cuts[0].amount), num(cuts[0].balanceAfter)]).toEqual([`settlement:${w.s.id}`, 4_000, 0]);
    expect(await w.audit("HOLIDAY_RECOVERY_SETTLED", adj.id)).toHaveLength(1);
    const listed = (await listHolidayAdjustments(w.fin, { status: "RECOVERED" })).find((a) => a.id === adj.id)!;
    expect([num(listed.recovered), num(listed.stillOwed)]).toEqual([4_000, 0]);
    expect((await heldShiftDays(db, w.t.org.id, d("2071-03-01"), d("2071-03-31"))).some((h) => h.status === "RECOVERED")).toBe(true);
  });

  it("refuses to release when the balance changed since the line was added (a payroll recovered part of it): remove the line and add it again; nothing is released", async () => {
    const w = await settlementWorld(true);
    const adj = await w.adjustment();
    await addHolidayRecovery(w.prep, w.s.id); // 4,000.00
    await w.partlyRecovered(adj.id); // then 2,666.40 is taken by a payroll: only 1,333.60 is owed
    await db.exitSettlement.update({ where: { id: w.s.id }, data: { status: "APPROVED" } });
    await expect(releaseSettlement(w.fin, w.s.id, w.period.id)).rejects.toThrow(/balance has changed/i);
    expect((await db.exitSettlement.findUniqueOrThrow({ where: { id: w.s.id } })).status).toBe("APPROVED");
    expect(await db.deduction.count({ where: { organizationId: w.t.org.id, employeeId: w.emp.id, deductionType: "RECOVERY", reason: { startsWith: "Overpaid holiday pay" } } })).toBe(0);
  });
});
