import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { payableSegments } from "@/lib/payroll/time-entry";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { createEmployee } from "@/server/services/employees";
import { listHolidayAdjustments, reviewHolidayAdjustment } from "@/server/services/holiday-adjustments";
import { createPeriod, createSupplementaryRun, runPayroll } from "@/server/services/payroll";
import { createStructure } from "@/server/services/structures";
import { approveTimeEntry, captureTimeEntry, submitTimeEntry } from "@/server/services/time-entries";
import { ctxFor, uid } from "../helpers";

/**
 * Hourly pay, the late-holiday adjustment, PIECE C2 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): with the company switch ON, a regular payroll recovers an overpayment of holiday pay (an approved adjustment with a
 * NEGATIVE net difference) as a Recovery deduction, up to the cap (33.33% of the payroll's total earnings, less the other deductions already in it, and never below zero net pay), once for each adjustment and payroll, and the rest is carried to the next
 * payroll. A guard is paid 8,000.00 for the holiday as a day not worked, then works only 2 hours of it (owed 4,000.00: net -4,000.00). Rates are INVENTED: weekday 1,000, holiday 2,000 an hour. Real payrolls in the demo company for 2075 to 2080, one year for each test.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const wat = (s: string) => new Date(`${s}:00+01:00`);

async function world(tag = uid()) {
  const hr = await ctxFor("HR_ADMIN");
  const payroll = await ctxFor("PAYROLL_ADMIN");
  const org = payroll.orgId;
  await db.leavePolicy.upsert({ where: { organizationId: org }, create: { organizationId: org, sickDaysPerYear: 5 }, update: { sickDaysPerYear: 5 } });
  const cat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: org, code: "GUARD" } });
  const structure = await createStructure(payroll, {
    code: `HP-${tag}`, name: `Holiday pay ${tag}`, effectiveFrom: "2040-01-01", activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await db.client.create({ data: { organizationId: org, code: `HQ${tag}`, name: `Holiday Client ${tag}` } });
  const contract = await db.contract.create({ data: { organizationId: org, clientId: client.id, contractNumber: `HQK${tag}`, name: `Holiday guarding ${tag}`, startDate: day("2040-01-01") } });
  const beat = await db.beat.create({ data: { organizationId: org, clientId: client.id, contractId: contract.id, code: `HQB${tag}`, name: `Holiday site ${tag}`, state: "Lagos" } });
  await db.contractRate.create({ data: { organizationId: org, contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: "200000", effectiveFrom: day("2040-01-01") } });
  // the demo company's role rate is shared by every hourly test file, and this file runs first: it starts in 2030, before any other file's periods, so the files after it still find a rate in force
  if (!(await db.hourlyRate.findFirst({ where: { organizationId: org, scope: "CATEGORY", categoryId: cat.id, status: "APPROVED", effectiveTo: null } })))
    await db.hourlyRate.create({ data: { organizationId: org, scope: "CATEGORY", categoryId: cat.id, weekdayRate: "1000", weekendRate: "1500", holidayRate: "2000", effectiveFrom: day("2030-01-01"), reason: "test", status: "APPROVED", proposedBy: "t", proposedByUserId: "t", decidedBy: "t2", decidedByUserId: "t2" } });
  let n = 0;
  const person = async (label: string, employmentDate = "2040-01-01") => {
    n += 1;
    const e = await createEmployee(hr, { firstName: "Hd", lastName: `${label}${tag}`, employmentDate, categoryId: cat.id, bankName: "GTBank", accountNumber: `71${String(Date.now()).slice(-7)}${n}`, accountName: `HD ${label}` } as never);
    await db.employeeCompensationType.create({ data: { organizationId: org, employeeId: e.id, type: "HOURLY", effectiveFrom: day(employmentDate), reason: "test", status: "APPROVED", proposedBy: "t", proposedByUserId: "t", decidedBy: "t", decidedByUserId: "t2" } });
    return e;
  };
  const shift = async (employeeId: string, from: string, to: string) => {
    const cin = wat(from);
    const cout = wat(to);
    const en = await db.timeEntry.create({ data: { organizationId: org, employeeId, clientId: client.id, contractId: contract.id, beatId: beat.id, clockIn: cin, clockOut: cout, status: "APPROVED", capturedBy: "cap", capturedByUserId: "cap-user", decidedBy: "dec", decidedByUserId: "dec-user", decidedAt: new Date(), placeState: "Lagos", calendarConfirmed: true, payableMinutes: (cout.getTime() - cin.getTime()) / 60000 } });
    await db.timeEntrySegment.createMany({ data: payableSegments(cin, cout, [], new Set()).map((s) => ({ organizationId: org, entryId: en.id, date: day(s.date), dayClass: s.dayClass, minutes: s.minutes })) });
  };
  /** Eight-hour shifts Monday to Thursday of the week of 1 January 2046: 4 days worked, 32 h: an average of 8 h a day, usual days Monday to Thursday. */
  const usualWeek = async (employeeId: string) => {
    for (const date of ["2046-01-01", "2046-01-02", "2046-01-03", "2046-01-04"]) await shift(employeeId, `${date}T08:00`, `${date}T16:00`);
  };
  const record = (runId: string, employeeId: string) => db.payrollRecord.findFirstOrThrow({ where: { runId, employeeId } });
  const holidayLines = (recordId: string) => db.hourlyAllowanceLine.findMany({ where: { recordId, kind: "HOLIDAY_NOT_WORKED" }, orderBy: { amount: "asc" } });
  return { payroll, org, person, shift, usualWeek, record, holidayLines, beat };
}

const YEARS = [2075, 2076, 2077, 2078, 2079, 2080]; // one year for each test, because a locked payroll month stays locked
/** The first Monday of a month, and a day some days later (as ISO dates). */
const firstMonday = (year: number, month: number) => {
  const first = new Date(Date.UTC(year, month - 1, 1));
  first.setUTCDate(1 + ((8 - first.getUTCDay()) % 7));
  return first.toISOString().slice(0, 10);
};
const plus = (isoDate: string, n: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Lagos holiday of a test year: the second Monday of March. */
const holidayOf = (year: number) => plus(firstMonday(year, 3), 7);

let payrollCtx: Awaited<ReturnType<typeof ctxFor>>;
let hourlyBefore: { enabled: boolean } | null = null;

// the demo company has hourly pay switched off (time entries need it on): switched on for this file, put back after; and the Lagos holidays used here are made once
beforeAll(async () => {
  payrollCtx = await ctxFor("PAYROLL_ADMIN");
  const org = payrollCtx.orgId;
  hourlyBefore = await db.hourlyPaySetting.findUnique({ where: { organizationId: org }, select: { enabled: true } });
  await db.hourlyPaySetting.upsert({ where: { organizationId: org }, update: { enabled: true }, create: { organizationId: org, enabled: true, changedBy: "test", changedByUserId: "test" } });
  for (const year of YEARS) {
    const h = await db.publicHoliday.create({ data: { organizationId: org, date: day(holidayOf(year)), name: `Test Lagos holiday ${year}`, createdBy: "test" } });
    await db.publicHolidayState.create({ data: { organizationId: org, holidayId: h.id, state: "Lagos", createdBy: "test" } });
  }
}, 120_000);
afterAll(async () => {
  const org = (await ctxFor("PAYROLL_ADMIN")).orgId;
  await db.hourlyPaySetting.updateMany({ where: { organizationId: org }, data: { holidayRecoveryEnabled: false } });
  // the demo company is shared by every test file: the periods this file opened are CLOSED so no other file (piece B's "no open payroll after the original period") finds an open period in 2075 to 2080
  await db.payrollPeriod.updateMany({ where: { organizationId: org, year: { in: YEARS } }, data: { status: "CLOSED" } });
  if (hourlyBefore) await db.hourlyPaySetting.update({ where: { organizationId: org }, data: { enabled: hourlyBefore.enabled } });
  else await db.hourlyPaySetting.deleteMany({ where: { organizationId: org } });
});

const periodOf = async (year: number, month: number) => (await db.payrollPeriod.findFirst({ where: { organizationId: payrollCtx.orgId, year, month } })) ?? createPeriod(payrollCtx, year, month);
/** A person whose usual days are Monday to Thursday (8 h), with the Monday holiday of the year paid as not worked by a March payroll that is then locked: 8,000 paid. */
async function paidAsNotWorked(label: string, year: number) {
  const w = await world();
  const e = await w.person(label);
  for (let i = 0; i < 4; i++) {
    const date = plus(firstMonday(year, 1), i);
    await w.shift(e.id, `${date}T08:00`, `${date}T16:00`);
  }
  const sup = await ctxFor("SUPERVISOR");
  await db.beat.update({ where: { id: w.beat.id }, data: { supervisorId: sup.userId } });
  const march = await periodOf(year, 3);
  const run = await runPayroll(w.payroll, march.id);
  const rec = await w.record(run.id, e.id);
  const line = (await w.holidayLines(rec.id))[0];
  expect(num(line.amount)).toBe(8_000);
  await db.payrollPeriod.update({ where: { id: march.id }, data: { status: "LOCKED" } });
  return { w, e, run, rec, line, sup, holiday: holidayOf(year) };
}
/** A shift captured by operations, submitted and approved by `approver` (never the person who captured it). */
async function lateShift(w: Awaited<ReturnType<typeof world>>, employeeId: string, from: string, to: string, approver: Awaited<ReturnType<typeof ctxFor>>) {
  const ops = await ctxFor("OPERATIONS");
  const entry = await captureTimeEntry(ops, { employeeId, beatId: w.beat.id, clockIn: from, clockOut: to });
  await submitTimeEntry(ops, entry.id);
  return approveTimeEntry(approver, entry.id, { breaks: "" });
}

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.01);
const periodIn = async (year: number, month: number) => periodOf(year, month);
const count = (orgId: string, action: string, entityId: string) => db.auditLog.count({ where: { organizationId: orgId, action, entityId } });
const finding = (runId: string, employeeId: string, code: string) => db.payrollValidationIssue.findMany({ where: { runId, employeeId, code } });
const recoveryOf = (org: string, on: boolean) => db.hourlyPaySetting.update({ where: { organizationId: org }, data: { holidayRecoveryEnabled: on } });
const linesOf = (rec: { lines: unknown }) => rec.lines as unknown as Array<{ type: string; code: string; name: string; amount: number }>;

/** A guard paid 8,000.00 for the holiday as a day not worked, who then works only 2 hours of it: owed 4,000.00, so the adjustment is approved at NET -4,000.00; with 8 hours of ordinary pay (8,000.00) in April and in May. */
async function overpaid(label: string, year: number, months: number[] = [4]) {
  const base = await paidAsNotWorked(label, year);
  await lateShift(base.w, base.e.id, `${base.holiday}T08:00`, `${base.holiday}T10:00`, base.sup);
  const adj = await db.holidayAdjustment.findFirstOrThrow({ where: { organizationId: base.w.org, employeeId: base.e.id } });
  const approved = await reviewHolidayAdjustment(payrollCtx, adj.id, "APPROVED");
  expect(num(approved.netDifference)).toBe(-4_000);
  for (const m of months) {
    const monday = firstMonday(year, m);
    await base.w.shift(base.e.id, `${monday}T08:00`, `${monday}T16:00`); // an ordinary Monday: 8 h at 1,000 = 8,000.00 of earnings
  }
  return { ...base, adj };
}
const cuts = (adjustmentId: string) => db.holidayAdjustmentRecovery.findMany({ where: { adjustmentId }, orderBy: { createdAt: "asc" } });

describe("piece C2: a payroll takes a recovery of overpaid holiday pay, within the cap, once", () => {
  it("while the switch is OFF (the default) nothing is taken, the adjustment stays approved and the earlier critical finding still says recovery is not available", async () => {
    const { w, e, adj } = await overpaid("Off", YEARS[0]);
    await recoveryOf(w.org, false);
    const apr = await runPayroll(w.payroll, (await periodIn(YEARS[0], 4)).id);
    const rec = await w.record(apr.id, e.id);
    expect(linesOf(rec).some((l) => l.code === "RECOVERY")).toBe(false);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("APPROVED");
    expect(await finding(apr.id, e.id, "HOLIDAY_ADJUSTMENT_RECOVERY_PENDING")).toHaveLength(1);
    expect(await cuts(adj.id)).toHaveLength(0);
  });

  it("with the switch ON, April takes up to the cap (33.33% of 8,000.00 = 2,666.40) as a Recovery deduction, the adjustment becomes RECOVERING with the cut linked to the run and the record, audited once, net pay is lower by exactly that, and calculating again changes nothing", async () => {
    const { w, e, adj } = await overpaid("On", YEARS[1]);
    await recoveryOf(w.org, true);
    const apr = await periodIn(YEARS[1], 4);
    const run = await runPayroll(w.payroll, apr.id);
    const rec = await w.record(run.id, e.id);
    const line = linesOf(rec).filter((l) => l.code === "RECOVERY");
    expect(line).toHaveLength(1);
    near(line[0].amount, 2_666.4);
    expect(line[0].type).toBe("DEDUCTION");
    expect(line[0].name).toContain("holiday adjustment");
    near(num(rec.otherDeductions), 2_666.4);
    near(num(rec.netPay), num(rec.totalEarnings) - num(rec.totalDeductions));
    const after = await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
    expect(after.status).toBe("RECOVERING");
    const rows = await cuts(adj.id);
    expect(rows).toHaveLength(1);
    expect([num(rows[0].amount), num(rows[0].balanceAfter), rows[0].runId, rows[0].recordId, rows[0].employeeId]).toEqual([2_666.4, 1_333.6, run.id, rec.id, e.id]);
    expect(await count(w.org, "HOLIDAY_RECOVERY_CUT", adj.id)).toBe(1);
    // a finding says what is still owed
    const f = await finding(run.id, e.id, "HOLIDAY_RECOVERY_BALANCE");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("WARNING");
    expect(f[0].message).toContain("1,333.60");
    // calculated again: replaced, never added
    const again = await runPayroll(w.payroll, apr.id);
    expect(again.id).toBe(run.id);
    const rec2 = await w.record(run.id, e.id);
    expect(linesOf(rec2).filter((l) => l.code === "RECOVERY")).toHaveLength(1);
    near(num(rec2.otherDeductions), 2_666.4);
    const rows2 = await cuts(adj.id);
    expect(rows2).toHaveLength(1);
    expect(rows2[0].recordId).toBe(rec2.id);
    expect(await count(w.org, "HOLIDAY_RECOVERY_CUT", adj.id)).toBe(1); // the same cut is not audited twice
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("RECOVERING");
  });

  it("is taken in order across payrolls: May does nothing while April has not been calculated, April takes 2,666.40, May then takes the 1,333.60 still owed and the adjustment is RECOVERED; recalculating either leaves the total at 4,000.00", async () => {
    const { w, e, adj } = await overpaid("Order", YEARS[2], [4, 5]);
    await recoveryOf(w.org, true);
    const apr = await periodIn(YEARS[2], 4);
    const may = await periodIn(YEARS[2], 5);
    const mayFirst = await runPayroll(w.payroll, may.id);
    expect(linesOf(await w.record(mayFirst.id, e.id)).some((l) => l.code === "RECOVERY")).toBe(false); // not May's turn: April is the earliest open period
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("APPROVED");
    const aprRun = await runPayroll(w.payroll, apr.id);
    near(linesOf(await w.record(aprRun.id, e.id)).find((l) => l.code === "RECOVERY")!.amount, 2_666.4);
    const mayRun = await runPayroll(w.payroll, may.id);
    near(linesOf(await w.record(mayRun.id, e.id)).find((l) => l.code === "RECOVERY")!.amount, 1_333.6);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("RECOVERED");
    expect(await count(w.org, "HOLIDAY_RECOVERY_CUT", adj.id)).toBe(2);
    expect(await count(w.org, "HOLIDAY_RECOVERY_COMPLETED", adj.id)).toBe(1);
    // recalculated: the totals do not move
    await runPayroll(w.payroll, apr.id);
    await runPayroll(w.payroll, may.id);
    const total = (await cuts(adj.id)).reduce((s, c) => s + num(c.amount), 0);
    near(total, 4_000);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("RECOVERED");
    // the list shows what was recovered and what is still owed
    const listed = (await listHolidayAdjustments(payrollCtx, { status: "RECOVERED" })).find((a) => a.id === adj.id)!;
    near(num(listed.recovered), 4_000);
    near(num(listed.stillOwed), 0);
  });

  it("a person with no pay in the payroll has nothing taken: the adjustment stays approved and a finding says the balance is still owed", async () => {
    const { w, e, adj } = await overpaid("NoPay", YEARS[3], []); // no April work at all
    await recoveryOf(w.org, true);
    const run = await runPayroll(w.payroll, (await periodIn(YEARS[3], 4)).id);
    expect(await db.payrollRecord.count({ where: { runId: run.id, employeeId: e.id } })).toBe(0);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("APPROVED");
    expect(await cuts(adj.id)).toHaveLength(0);
    const f = await finding(run.id, e.id, "HOLIDAY_RECOVERY_BALANCE");
    expect(f).toHaveLength(1);
    expect(f[0].message).toMatch(/no pay/i);
    expect(f[0].message).toContain("4,000.00");
  });

  it("a supplementary payroll takes no recovery and never pays the shift of an adjustment that is recovering or recovered", async () => {
    const { w, e, adj, sup, holiday } = await overpaid("Supp", YEARS[4], [4, 5]);
    await recoveryOf(w.org, true);
    await runPayroll(w.payroll, (await periodIn(YEARS[4], 4)).id); // RECOVERING
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("RECOVERING");
    const other = await w.person("Tuesday");
    await lateShift(w, other.id, `${plus(holiday, 1)}T08:00`, `${plus(holiday, 1)}T16:00`, sup);
    const march = await periodIn(YEARS[4], 3);
    const supp = await createSupplementaryRun(w.payroll, march.id, "Late shifts");
    expect(await db.payrollRecord.count({ where: { runId: supp.id, employeeId: e.id } })).toBe(0); // the 2-hour shift is settled by the adjustment
    expect(num((await w.record(supp.id, other.id)).earnedGross)).toBeGreaterThan(0);
    for (const r of await db.payrollRecord.findMany({ where: { runId: supp.id } })) expect(linesOf(r).some((l) => l.code === "RECOVERY")).toBe(false);
    expect(await cuts(adj.id)).toHaveLength(1);
    // recovered in full: still held
    await runPayroll(w.payroll, (await periodIn(YEARS[4], 5)).id);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("RECOVERED");
    const other2 = await w.person("Wednesday");
    await lateShift(w, other2.id, `${plus(holiday, 2)}T08:00`, `${plus(holiday, 2)}T16:00`, sup);
    const supp2 = await createSupplementaryRun(w.payroll, march.id, "More late shifts");
    expect(await db.payrollRecord.count({ where: { runId: supp2.id, employeeId: e.id } })).toBe(0);
  });

  it("other deductions already in the payroll use up the cap first: a 2,000.00 penalty leaves 666.40 of the 2,666.40 for the recovery", async () => {
    const { w, e, adj } = await overpaid("Penalty", YEARS[5]);
    await recoveryOf(w.org, true);
    const apr = await periodIn(YEARS[5], 4);
    await db.deduction.create({ data: { organizationId: w.org, employeeId: e.id, deductionType: "PENALTY", amount: "2000", periodId: apr.id, reason: "Late to post", authorityReference: "HR-REF-1", requestedBy: "t", approvedBy: "t2", status: "APPROVED" } });
    const run = await runPayroll(w.payroll, apr.id);
    const rec = await w.record(run.id, e.id);
    near(linesOf(rec).find((l) => l.code === "RECOVERY")!.amount, 666.4);
    near(linesOf(rec).find((l) => l.code === "PENALTY")!.amount, 2_000);
    near(num(rec.otherDeductions), 2_666.4);
    const rows = await cuts(adj.id);
    expect([num(rows[0].amount), num(rows[0].balanceAfter)]).toEqual([666.4, 3_333.6]);
  });
});
