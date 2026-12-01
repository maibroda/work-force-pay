import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { payableSegments } from "@/lib/payroll/time-entry";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { createEmployee } from "@/server/services/employees";
import { reviewHolidayAdjustment } from "@/server/services/holiday-adjustments";
import { recordRecoveryNotice, waiveHolidayRecovery } from "@/server/services/holiday-recovery";
import { createPeriod, createSupplementaryRun, runPayroll } from "@/server/services/payroll";
import { createStructure } from "@/server/services/structures";
import { approveTimeEntry, captureTimeEntry, submitTimeEntry } from "@/server/services/time-entries";
import { ctxFor, uid } from "../helpers";

/**
 * Hourly pay, the late-holiday adjustment, PIECE C3 in the payroll (docs/plans/hourly-holiday-recovery-plan.md): a WAIVED adjustment keeps what its payrolls already took (calculating that payroll again takes the same cut again), takes nothing more in later
 * payrolls, and its late shift stays settled; the date the person was told appears on the payslip's Recovery line. A guard is paid 8,000.00 for the holiday as a day not worked, then works 2 hours of it (owed 4,000.00: net -4,000.00).
 * Rates are INVENTED: weekday 1,000, holiday 2,000 an hour. Real payrolls in the demo company for 2081 and 2082, closed afterwards.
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

const YEARS = [2081, 2082]; // one year for each test, because a locked payroll month stays locked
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
const recoveryOn = (org: string) => db.hourlyPaySetting.update({ where: { organizationId: org }, data: { holidayRecoveryEnabled: true } });
const linesOf = (rec: { lines: unknown }) => rec.lines as unknown as Array<{ type: string; code: string; name: string; amount: number }>;
const approverCtx = () => ctxFor("FINANCE"); // a person with the payroll approval right who did not review the adjustment (the reviewer is the payroll administrator)

/** A guard paid 8,000.00 for the holiday as a day not worked, who then works 2 hours of it (owed 4,000.00: net -4,000.00); 8 h of ordinary pay (8,000.00) in each month asked for. */
async function overpaid(label: string, year: number, months: number[]) {
  const base = await paidAsNotWorked(label, year);
  await lateShift(base.w, base.e.id, `${base.holiday}T08:00`, `${base.holiday}T10:00`, base.sup);
  const adj = await db.holidayAdjustment.findFirstOrThrow({ where: { organizationId: base.w.org, employeeId: base.e.id } });
  await reviewHolidayAdjustment(payrollCtx, adj.id, "APPROVED");
  for (const m of months) {
    const monday = firstMonday(year, m);
    await base.w.shift(base.e.id, `${monday}T08:00`, `${monday}T16:00`);
  }
  return { ...base, adj };
}

describe("piece C3 in the payroll: a waiver and the notice date", () => {
  it("waiving the balance after April took 2,666.40: April calculated again still takes the same cut (what was taken stays taken), May takes nothing, the adjustment stays WAIVED with 1,333.60 waived, and the payslip line names the date the person was told", async () => {
    const { w, e, adj } = await overpaid("Waive", YEARS[0], [4, 5]);
    await recoveryOn(w.org);
    const apr = await periodIn(YEARS[0], 4);
    const may = await periodIn(YEARS[0], 5);
    await recordRecoveryNotice(payrollCtx, adj.id, "2000-01-05");
    const aprRun = await runPayroll(w.payroll, apr.id);
    const first = linesOf(await w.record(aprRun.id, e.id)).find((l) => l.code === "RECOVERY")!;
    near(first.amount, 2_666.4);
    expect(first.name).toContain("told on 2000-01-05");
    // waived by a different approver
    const waived = await waiveHolidayRecovery(await approverCtx(), adj.id, "The company will not chase the rest");
    expect([waived.status, num(waived.waivedAmount)]).toEqual(["WAIVED", 1_333.6]);
    // April calculated again keeps its cut and the adjustment stays waived
    const again = await runPayroll(w.payroll, apr.id);
    near(linesOf(await w.record(again.id, e.id)).find((l) => l.code === "RECOVERY")!.amount, 2_666.4);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("WAIVED");
    expect(await db.holidayAdjustmentRecovery.count({ where: { adjustmentId: adj.id } })).toBe(1);
    // May takes nothing: the balance was waived
    const mayRun = await runPayroll(w.payroll, may.id);
    expect(linesOf(await w.record(mayRun.id, e.id)).some((l) => l.code === "RECOVERY")).toBe(false);
    expect(await db.holidayAdjustmentRecovery.count({ where: { adjustmentId: adj.id } })).toBe(1);
    expect((await db.holidayAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("WAIVED");
  });

  it("waiving before any payroll took anything: no payroll takes anything, and a supplementary payroll still never pays the shift", async () => {
    const { w, e, adj, sup, holiday } = await overpaid("WaiveFirst", YEARS[1], [4]);
    await recoveryOn(w.org);
    await waiveHolidayRecovery(await approverCtx(), adj.id, "Decided before the first payroll");
    const run = await runPayroll(w.payroll, (await periodIn(YEARS[1], 4)).id);
    expect(linesOf(await w.record(run.id, e.id)).some((l) => l.code === "RECOVERY")).toBe(false);
    expect(await db.holidayAdjustmentRecovery.count({ where: { adjustmentId: adj.id } })).toBe(0);
    const other = await w.person("Tuesday");
    await lateShift(w, other.id, `${plus(holiday, 1)}T08:00`, `${plus(holiday, 1)}T16:00`, sup);
    const supp = await createSupplementaryRun(w.payroll, (await periodIn(YEARS[1], 3)).id, "Late shifts");
    expect(await db.payrollRecord.count({ where: { runId: supp.id, employeeId: e.id } })).toBe(0);
  });
});
