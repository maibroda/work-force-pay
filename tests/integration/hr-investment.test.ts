import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";

import { createEmployee } from "@/server/services/employees";
import { addRecruitmentCost } from "@/server/services/recruitment-analytics";
import { addBenefitCost, closeInitiative, createInitiative, hrInvestmentReport, listBenefitCosts, voidBenefitCost } from "@/server/services/hr-investment";
import { isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A6 (the founder's choices of 2026-12-03): workforce cost and HR investment. HR investment = the benefit costs HR records (company-wide, voided never deleted) + approved training costs + recruitment
 * costs; per employee and as a share of workforce cost; and HR initiatives measured by a figure the system works out, with a baseline FROZEN when the initiative is created. Recording needs hr.investment.manage, the
 * report analytics.view. "Today" is fixed at 2026-10-20 so every figure is exact. All people and amounts are invented.
 *
 * The month is October 2026 (previous: September). Four employees since 2020, a fifth from 10 Oct: direct headcount 4 on 30 Sep and 5 on 31 Oct (average 4.5), 4 and 4 for September (average 4).
 *   Workforce cost: October 2,000,000.00 (an approved run), September 1,500,000.00 (a locked run).
 *   October benefits: health cover 150,000.50, group life 40,000.25, wellness 20,000.00 (for the initiative) and a voided 999,999.00; September health cover 140,000.00.
 *   October training (a session on the 14th): approved 30,000.00 and 5,000.10; pending 7,777.00 and rejected 999.00 are not counted. October recruitment: 4,000.00.
 *   Absenteeism: September 1 absent of 5 scheduled = 20.0%; October 1 of 10 = 10.0%.
 */
const TODAY = "2026-10-20";
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");
  const mk = (name: string, employmentDate: string) => createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate, categoryId: t.guardId } as never);
  const [e1, e2, e3, e4] = [await mk("Emp1", "2020-01-01"), await mk("Emp2", "2020-01-01"), await mk("Emp3", "2020-01-01"), await mk("Emp4", "2020-01-01")];
  await mk("Emp5", "2026-10-10");

  // payroll: the Executive dashboard's workforce cost
  const period = (month: number) => db.payrollPeriod.create({ data: { organizationId: t.org.id, name: `2026-${month}`, year: 2026, month, startDate: day(`2026-${String(month).padStart(2, "0")}-01`), endDate: day(`2026-${String(month).padStart(2, "0")}-28`) } });
  const run = (periodId: string, status: string, cost: string) => db.payrollRun.create({ data: { organizationId: t.org.id, periodId, runNumber: 1, status, type: "REGULAR", totalEmployerCost: cost } as never });
  await run((await period(10)).id, "APPROVED", "2000000.00");
  await run((await period(9)).id, "LOCKED", "1500000.00");

  // the register, for the absenteeism initiative
  const client = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
  const con = await db.contract.create({ data: { organizationId: t.org.id, clientId: client.id, contractNumber: `K-${uid()}${uid()}`, name: "Guarding", startDate: day("2026-01-01") } });
  const beat = await db.beat.create({ data: { organizationId: t.org.id, clientId: client.id, contractId: con.id, code: `B${uid()}${uid()}`, name: `Site ${uid()}` } });
  const reg = (emp: { id: string }, date: string, status: string) =>
    db.workRegister.create({ data: { organizationId: t.org.id, date: day(date), employeeId: emp.id, clientId: client.id, contractId: con.id, beatId: beat.id, categoryId: t.guardId, attendanceStatus: status, recordedBy: "test" } as never });
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-09-10", "PRESENT");
  await reg(e1, "2026-09-11", "ABSENT");
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-10-05", "PRESENT");
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-10-06", "PRESENT");
  await reg(e1, "2026-10-07", "PRESENT");
  await reg(e2, "2026-10-07", "ABSENT");

  // training: one session in October, one in September with nothing recorded
  const programme = await db.trainingProgramme.create({ data: { organizationId: t.org.id, name: `Prog ${uid()}`, createdBy: "test" } });
  const session = await db.trainingSession.create({ data: { organizationId: t.org.id, programmeId: programme.id, sessionDate: day("2026-10-14"), seats: 10, createdBy: "test" } });
  const tline = (amount: string, status: string) =>
    db.trainingCostLine.create({ data: { organizationId: t.org.id, sessionId: session.id, kind: "FEE", amount, description: "Fee", status, recordedById: "u", recordedBy: "test" } as never });
  await tline("30000.00", "APPROVED");
  await tline("5000.10", "APPROVED");
  await tline("7777.00", "PENDING");
  await tline("999.00", "REJECTED");

  // recruitment: one requisition, one cost through the real service
  const req = await db.jobRequisition.create({
    data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "Guard", categoryId: t.guardId, justification: "Test", requestedBy: "test", requestedById: "test", status: "APPROVED", approvedAt: day("2026-08-01"), headcount: 1 } as never,
  });
  await addRecruitmentCost(hr, { requisitionId: req.id, category: "VETTING_CHECK", amount: "4000.00", incurredOn: "2026-10-06" });

  // the initiative, through the real service: it freezes September's absenteeism (20.0)
  const absenteeism = await createInitiative(hr, { name: "Attendance bonus trial", purpose: "Reduce unexplained absence", metricId: "absenteeism-rate", startDate: "2026-10-01", targetValue: "8" }, TODAY);

  // benefit costs through the real service
  await addBenefitCost(hr, { category: "HEALTH_COVER", amount: "150000.50", incurredOn: "2026-10-03", note: "Supplier SECRETNOTE-ABC" });
  await addBenefitCost(hr, { category: "GROUP_LIFE", amount: "40000.25", incurredOn: "2026-10-05" });
  await addBenefitCost(hr, { category: "WELLNESS", amount: "20000.00", incurredOn: "2026-10-06", initiativeId: absenteeism.id });
  const wrong = await addBenefitCost(hr, { category: "WELLNESS", amount: "999999.00", incurredOn: "2026-10-07", initiativeId: absenteeism.id });
  await voidBenefitCost(hr, wrong.id, "Entered twice");
  await addBenefitCost(hr, { category: "HEALTH_COVER", amount: "140000.00", incurredOn: "2026-09-03" });
  return { t, hr, analyst, absenteeism, e: { e1, e2, e3, e4 } };
}

type Report = Awaited<ReturnType<typeof hrInvestmentReport>>;
const card = (r: Report, id: string) => r.cards.find((c) => c.id === id)!;
const row = (r: Report, key: string) => r.breakdown.find((b) => b.key === key)!;

describe("who may open the report and who may record", () => {
  it("opens with analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      if (can(r, "analytics.view")) await expect(hrInvestmentReport(t.ctx(r), "2026-10", TODAY), r).resolves.toBeTruthy();
      else await expect(hrInvestmentReport(t.ctx(r), "2026-10", TODAY), r).rejects.toThrow(/permission/);
    }
  });

  it("records a cost, voids it, starts and closes an initiative only with hr.investment.manage: every other role is refused, including the ones that can open the report", async () => {
    const w = await world();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      const ctx = w.t.ctx(r, null, 7);
      const cost = () => addBenefitCost(ctx, { category: "WELLNESS", amount: "10.00", incurredOn: "2026-10-08" });
      const start = () => createInitiative(ctx, { name: `Trial by ${r}`, metricId: "attendance-rate", startDate: "2026-10-01", targetValue: "90" }, TODAY);
      if (can(r, "hr.investment.manage")) {
        const line = await cost();
        await expect(voidBenefitCost(ctx, line.id, "Test void")).resolves.toBeTruthy();
        const i = await start();
        await expect(closeInitiative(ctx, i.id, { status: "COMPLETED" }, TODAY)).resolves.toBeTruthy();
      } else {
        await expect(cost(), r).rejects.toThrow(/permission/);
        await expect(start(), r).rejects.toThrow(/permission/);
        await expect(listBenefitCosts(ctx, "2026-10", TODAY), r).rejects.toThrow(/permission/);
      }
    }
  });
});

describe("the HR investment total", () => {
  it("adds the benefits, the approved training and the recruitment, exactly: voided, pending and rejected lines are not counted", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    // benefits 150,000.50 + 40,000.25 + 20,000.00 = 210,000.75; training 30,000.00 + 5,000.10 = 35,000.10; recruitment 4,000.00
    expect(card(r, "hr-investment").value).toBe(249000.85);
    expect(row(r, "HEALTH_COVER").current).toBe(150000.5);
    expect(row(r, "GROUP_LIFE").current).toBe(40000.25);
    expect(row(r, "WELLNESS").current).toBe(20000);
    expect(row(r, "STAFF_EVENTS").current).toBeNull(); // nothing recorded is not a zero
    expect(row(r, "TRAINING").current).toBe(35000.1);
    expect(row(r, "RECRUITMENT").current).toBe(4000);
  });

  it("compares with the previous month and gives six months of trend, oldest first; spending has no better or worse", async () => {
    const w = await world();
    const c = card(await hrInvestmentReport(w.analyst, "2026-10", TODAY), "hr-investment");
    expect(c.previous).toBe(140000);
    expect(c.status).toBe("CHANGED");
    expect(c.trend.map((x) => x.month)).toEqual(["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect(c.trend.map((x) => x.value)).toEqual([null, null, null, null, 140000, 249000.85]);
  });

  it("warns that training cost waiting for approval is not counted", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    const q = card(r, "hr-investment").quality.find((x) => x.code === "TRAINING_PENDING");
    expect(q?.message).toMatch(/7777\.00/);
  });

  it("is not available, with the reason, in a month where nothing was recorded", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-07", TODAY);
    expect(card(r, "hr-investment").value).toBeNull();
    expect(card(r, "hr-investment").notAvailable).toMatch(/no benefit, training or recruitment cost/i);
    expect(card(r, "hr-investment-per-employee").value).toBeNull();
    expect(card(r, "hr-investment-share").value).toBeNull();
  });
});

describe("per employee and as a share of workforce cost", () => {
  it("divides by the average direct headcount, in kobo, rounded half up once", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    // 24,900,085 kobo x 2 / 9 (4 on 30 Sep, 5 on 31 Oct: average 4.5) = 5,533,352.2 -> 5,533,352 kobo
    expect(card(r, "hr-investment-per-employee").value).toBe(55333.52);
    expect(card(r, "hr-investment-per-employee").previous).toBe(35000); // 14,000,000 x 2 / 8
    expect(card(r, "hr-investment-per-employee").details[0]).toEqual({ label: "Average direct headcount", value: "4.5" });
  });

  it("is a percentage of the Executive dashboard's workforce cost to one decimal, half up", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    // 249,000.85 / 2,000,000.00 = 12.45004% -> 12.5 (it is above the half)
    expect(card(r, "hr-investment-share").value).toBe(12.5);
    expect(card(r, "hr-investment-share").previous).toBe(9.3); // 140,000 / 1,500,000 = 9.33%
    expect(r.workforceCost.value).toBe(2000000);
  });
});

describe("HR initiatives", () => {
  it("shows the frozen baseline, the figure now from the system, the target and the cost recorded, and says nothing about cause", async () => {
    const w = await world();
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    const i = r.initiatives.find((x) => x.id === w.absenteeism.id)!;
    expect(i).toMatchObject({ metricId: "absenteeism-rate", baselineMonth: "2026-09", baseline: 20, actual: 10, target: 8, betterWhen: "lower", unit: "percent", started: true });
    expect(i.movement).toBe(-10);
    expect(i.movementStatus).toBe("BETTER"); // lower is better
    expect(i.targetStatus).toBe("MISSES"); // 10 is above the target of 8
    expect(i.cost).toBe(20000); // the voided 999,999.00 on the same initiative is not counted
    expect(r.noCauseNote).toMatch(/no proof of cause/i);
  });

  it("freezes the baseline: later changes to September's records do not move it", async () => {
    const w = await world();
    await db.workRegister.create({
      data: { organizationId: w.t.org.id, date: day("2026-09-12"), employeeId: w.e.e2.id, clientId: (await db.client.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).id, contractId: (await db.contract.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).id, beatId: (await db.beat.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).id, categoryId: w.t.guardId, attendanceStatus: "ABSENT", recordedBy: "test" } as never,
    });
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    expect(r.initiatives.find((x) => x.id === w.absenteeism.id)!.baseline).toBe(20); // September is now 2 of 6 = 33.3, but the baseline stays as it was
    const stored = await db.hrInitiative.findUniqueOrThrow({ where: { id: w.absenteeism.id } });
    expect(Number(stored.baselineValue!.toString())).toBe(20);
  });

  it("has no baseline, and says so, when the system had no figure for the month before it started", async () => {
    const w = await world();
    const none = await createInitiative(w.hr, { name: "Revenue drive", metricId: "revenue-per-employee", startDate: "2026-10-01", targetValue: "300000" }, TODAY);
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    const i = r.initiatives.find((x) => x.id === none.id)!;
    expect(i.baseline).toBeNull();
    expect(i.movementStatus).toBe("UNKNOWN");
    expect(r.quality.map((q) => q.code)).toContain("INITIATIVE_NO_BASELINE");
  });

  it("is not started in a month before its start month", async () => {
    const w = await world();
    const i = (await hrInvestmentReport(w.analyst, "2026-08", TODAY)).initiatives.find((x) => x.id === w.absenteeism.id)!;
    expect(i.started).toBe(false);
    expect(i.actual).toBeNull();
  });

  it("refuses a figure that cannot measure an initiative, a start after this month, and a target that is not allowed", async () => {
    const w = await world();
    const ok = { name: "Trial", metricId: "attendance-rate", startDate: "2026-10-01", targetValue: "90" };
    await expect(createInitiative(w.hr, { ...ok, metricId: "headcount" }, TODAY)).rejects.toThrow(/can't measure/i);
    await expect(createInitiative(w.hr, { ...ok, metricId: "overtime-hours" }, TODAY)).rejects.toThrow(/can't measure/i);
    await expect(createInitiative(w.hr, { ...ok, metricId: "shift-fulfilment" }, TODAY)).rejects.toThrow(/can't measure/i);
    await expect(createInitiative(w.hr, { ...ok, metricId: "hr-investment" }, TODAY)).rejects.toThrow(/can't measure/i);
    await expect(createInitiative(w.hr, { ...ok, startDate: "2026-11-01" }, TODAY)).rejects.toThrow(/end of the current month/i);
    await expect(createInitiative(w.hr, { ...ok, targetValue: "101" }, TODAY)).rejects.toThrow(/100/);
    await expect(createInitiative(w.hr, { ...ok, targetValue: "0" }, TODAY)).rejects.toThrow(/above zero/i);
    await expect(createInitiative(w.hr, { ...ok, name: "ab" }, TODAY)).rejects.toThrow(/name/i);
    await expect(createInitiative(w.hr, { ...ok, startDate: "2026-02-30" }, TODAY)).rejects.toThrow(/real date/i);
  });

  it("closes as completed or cancelled (a cancellation needs a reason), once, never before it started, and never changes the baseline or target", async () => {
    const w = await world();
    await expect(closeInitiative(w.hr, w.absenteeism.id, { status: "CANCELLED" }, TODAY)).rejects.toThrow(/reason/i);
    await expect(closeInitiative(w.hr, w.absenteeism.id, { status: "COMPLETED", closedOn: "2026-09-30" }, TODAY)).rejects.toThrow(/before the initiative started/i);
    await expect(closeInitiative(w.hr, w.absenteeism.id, { status: "COMPLETED", closedOn: "2026-10-25" }, TODAY)).rejects.toThrow(/future/i);
    await closeInitiative(w.hr, w.absenteeism.id, { status: "COMPLETED", closedOn: "2026-10-18" }, TODAY);
    await expect(closeInitiative(w.hr, w.absenteeism.id, { status: "COMPLETED" }, TODAY)).rejects.toThrow(/already closed/i);
    const r = await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    expect(r.initiatives.find((x) => x.id === w.absenteeism.id)).toMatchObject({ status: "COMPLETED", closedOn: "2026-10-18", baseline: 20, target: 8 });
  });
});

describe("benefit cost lines", () => {
  it("refuse an amount that is not above zero or has part of a kobo, a category that is not one of the six, and a day in the future", async () => {
    const w = await world();
    const ok = { category: "WELLNESS" as const, amount: "100.00", incurredOn: "2026-10-08" };
    await expect(addBenefitCost(w.hr, { ...ok, amount: "0" })).rejects.toThrow(/above zero/i);
    await expect(addBenefitCost(w.hr, { ...ok, amount: "-5" })).rejects.toThrow(/above zero/i);
    await expect(addBenefitCost(w.hr, { ...ok, amount: "10.001" })).rejects.toThrow(/kobo|amount/i);
    await expect(addBenefitCost(w.hr, { ...ok, category: "BONUS" as never })).rejects.toThrow(/category/i);
    await expect(addBenefitCost(w.hr, { ...ok, incurredOn: "2099-01-01" })).rejects.toThrow(/future/i);
    await expect(addBenefitCost(w.hr, { ...ok, note: "x".repeat(201) })).rejects.toThrow(/200/);
  });

  it("cannot be added to a cancelled initiative, or to one that belongs to another company", async () => {
    const w = await world();
    const gone = await createInitiative(w.hr, { name: "Cancelled trial", metricId: "attendance-rate", startDate: "2026-10-01", targetValue: "90" }, TODAY);
    await closeInitiative(w.hr, gone.id, { status: "CANCELLED", note: "Dropped" }, TODAY);
    await expect(addBenefitCost(w.hr, { category: "WELLNESS", amount: "10", incurredOn: "2026-10-08", initiativeId: gone.id })).rejects.toThrow(/cancelled/i);
    const other = await world();
    await expect(addBenefitCost(w.hr, { category: "WELLNESS", amount: "10", incurredOn: "2026-10-08", initiativeId: other.absenteeism.id })).rejects.toThrow(/not found/i);
  });

  it("are voided with a reason, once, and stay on the list marked void", async () => {
    const w = await world();
    const lines = await listBenefitCosts(w.hr, "2026-10", TODAY);
    expect(lines).toHaveLength(4);
    const voided = lines.filter((l) => l.voided);
    expect(voided).toHaveLength(1);
    expect(voided[0]).toMatchObject({ amount: 999999, voidReason: "Entered twice" });
    await expect(voidBenefitCost(w.hr, voided[0].id, "Again")).rejects.toThrow(/already voided/i);
    const live = lines.find((l) => !l.voided)!;
    await expect(voidBenefitCost(w.hr, live.id, "")).rejects.toThrow(/reason/i);
  });
});

describe("privacy and the audit log", () => {
  it("keeps the note, the purpose and the name out of the audit log: it holds ids, categories, amounts, dates and figures", async () => {
    const w = await world();
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: { in: ["HR_BENEFIT_COST_ADD", "HR_BENEFIT_COST_VOID", "HR_INITIATIVE_CREATE", "HR_INITIATIVE_CLOSE"] } } });
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const text = JSON.stringify(rows);
    for (const secret of ["SECRETNOTE-ABC", "Attendance bonus trial", "Reduce unexplained absence", "Entered twice"]) expect(text).not.toContain(secret);
    expect(rows.find((r) => r.action === "HR_INITIATIVE_CREATE")?.newValue).toMatchObject({ metricId: "absenteeism-rate", baselineMonth: "2026-09", baselineValue: 20, targetValue: "8" });
  });

  it("shows the report to people who may open it without the cost notes, and no employee anywhere", async () => {
    const w = await world();
    const text = JSON.stringify(await hrInvestmentReport(w.t.ctx("FINANCE"), "2026-10", TODAY));
    expect(text).not.toContain("SECRETNOTE-ABC");
    for (const e of Object.values(w.e)) for (const s of [e.employeeNumber, e.firstName, e.id]) expect(text).not.toContain(s);
    expect(text).not.toContain("Zzperson");
  });

  it("never reads sickness records, however the initiative is measured", async () => {
    const w = await world();
    await createInitiative(w.hr, { name: "Absence trial", metricId: "absenteeism-rate", startDate: "2026-10-01", targetValue: "5" }, TODAY);
    await hrInvestmentReport(w.analyst, "2026-10", TODAY);
    const views = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SENSITIVE_VIEW", newValue: { path: ["kind"], equals: "SICKNESS" } } });
    expect(views).toHaveLength(0);
  });
});

describe("one company never sees another's figures", () => {
  it("shows nothing from this world in another company's report, and cannot void another company's line", async () => {
    const w = await world();
    const other = await isolatedOrg();
    const r = await hrInvestmentReport(other.ctx("COMPANY_ADMIN"), "2026-10", TODAY);
    for (const c of r.cards) expect(c.value, c.id).toBeNull();
    expect(r.initiatives).toHaveLength(0);
    const someLine = (await listBenefitCosts(w.hr, "2026-10", TODAY))[0];
    await expect(voidBenefitCost(other.ctx("HR_ADMIN"), someLine.id, "Not mine")).rejects.toThrow(/not found/i);
  });
});
