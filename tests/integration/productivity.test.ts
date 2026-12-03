import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";

import { createEmployee } from "@/server/services/employees";
import { productivityReport } from "@/server/services/productivity";
import { executiveDashboard } from "@/server/services/hr-metrics";
import { setMetricTarget, TARGETABLE_METRICS } from "@/server/services/metric-targets";
import { isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A5 (the founder's choices of 2026-12-03): productivity. Post coverage, attendance, absenteeism, overtime hours, revenue per employee and revenue per deployed operative, with the
 * previous month, six months of trend and targets; shift fulfilment is "not available" until a strength per shift exists. Read-only; needs analytics.view. All people, sites and amounts are invented.
 *
 * The month is October 2026 (previous: September). Employees E1-E4 have been on the register since 2020; E5 starts 10 Oct; E6 left on 15 Sep. A consultant is on the register but is not a direct employee.
 *   Sites: A (approved strength 3), B (strength 2), N (no approved strength recorded).
 *   Deployments: E1-E3 at A all year; E4 at B until 15 Oct; E5 at B from 10 Oct; E6 at A until she left.
 *   October register: A 5th P P L; A 6th P A A; A 7th LEAVE OFF SUSPENDED; B 5th P; B 12th P P P; N 8th P A.
 *   September register: A 10th P P P P (E6 too); A 11th P A P A.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");
  const mk = (name: string, employmentDate: string) => createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate, categoryId: t.guardId } as never);
  const [e1, e2, e3, e4] = [await mk("Emp1", "2020-01-01"), await mk("Emp2", "2020-01-01"), await mk("Emp3", "2020-01-01"), await mk("Emp4", "2020-01-01")];
  const e5 = await mk("Emp5", "2026-10-10");
  const e6 = await mk("Emp6", "2020-01-01");
  await db.employee.update({ where: { id: e6.id }, data: { exitDate: day("2026-09-15"), status: "EXITED" } });
  const consultant = await mk("Consult", "2025-01-01");
  await db.employmentContract.create({ data: { organizationId: t.org.id, contractNumber: `C-${uid()}${uid()}`, employeeId: consultant.id, type: "CONSULTANT", jobTitle: "Role", createdBy: "test", startDate: day("2025-01-01") } });

  const client = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
  const con = await db.contract.create({ data: { organizationId: t.org.id, clientId: client.id, contractNumber: `K-${uid()}${uid()}`, name: "Guarding", startDate: day("2026-01-01") } });
  const beat = (name: string, approvedStrength?: number) =>
    db.beat.create({ data: { organizationId: t.org.id, clientId: client.id, contractId: con.id, code: `B${uid()}${uid()}`, name: `${name} ${uid()}`, ...(approvedStrength === undefined ? {} : { approvedStrength }) } });
  const a = await beat("SiteA", 3);
  const b = await beat("SiteB", 2);
  const n = await beat("SiteN");

  const deploy = (emp: { id: string }, at: { id: string }, startDate: string, endDate: string | null = null) =>
    db.deployment.create({ data: { organizationId: t.org.id, employeeId: emp.id, clientId: client.id, contractId: con.id, beatId: at.id, categoryId: t.guardId, startDate: day(startDate), endDate: endDate ? day(endDate) : null, status: endDate ? "ENDED" : "ACTIVE" } });
  for (const e of [e1, e2, e3]) await deploy(e, a, "2026-01-01");
  await deploy(e4, b, "2026-01-01", "2026-10-15");
  await deploy(e5, b, "2026-10-10");
  await deploy(e6, a, "2026-01-01", "2026-09-15");

  const reg = (emp: { id: string }, at: { id: string }, date: string, status: string) =>
    db.workRegister.create({ data: { organizationId: t.org.id, date: day(date), employeeId: emp.id, clientId: client.id, contractId: con.id, beatId: at.id, categoryId: t.guardId, attendanceStatus: status, recordedBy: "test" } as never });
  await reg(e1, a, "2026-10-05", "PRESENT");
  await reg(e2, a, "2026-10-05", "PRESENT");
  await reg(e3, a, "2026-10-05", "LATE");
  await reg(e1, a, "2026-10-06", "PRESENT");
  await reg(e2, a, "2026-10-06", "ABSENT");
  await reg(e3, a, "2026-10-06", "ABSENT");
  await reg(e1, a, "2026-10-07", "LEAVE");
  await reg(e2, a, "2026-10-07", "OFF");
  await reg(e3, a, "2026-10-07", "SUSPENDED");
  await reg(e4, b, "2026-10-05", "PRESENT");
  await reg(e4, b, "2026-10-12", "PRESENT");
  await reg(e5, b, "2026-10-12", "PRESENT");
  await reg(e1, b, "2026-10-12", "PRESENT");
  await reg(e4, n, "2026-10-08", "PRESENT");
  await reg(e1, n, "2026-10-08", "ABSENT");
  for (const e of [e1, e2, e3, e6]) await reg(e, a, "2026-09-10", "PRESENT");
  await reg(e1, a, "2026-09-11", "PRESENT");
  await reg(e2, a, "2026-09-11", "ABSENT");
  await reg(e3, a, "2026-09-11", "PRESENT");
  await reg(e6, a, "2026-09-11", "ABSENT");

  // overtime: October has two approved or processed records (and a third), one pending and one rejected that must not count; September has one
  const period = (year: number, month: number) => db.payrollPeriod.create({ data: { organizationId: t.org.id, name: `${year}-${month}`, year, month, startDate: day(`${year}-${String(month).padStart(2, "0")}-01`), endDate: day(`${year}-${String(month).padStart(2, "0")}-28`) } });
  const oct = await period(2026, 10);
  const sep = await period(2026, 9);
  const ot = (emp: { id: string }, periodId: string, date: string, hours: string, status: string) =>
    db.overtime.create({ data: { organizationId: t.org.id, employeeId: emp.id, clientId: client.id, contractId: con.id, beatId: a.id, periodId, date: day(date), hours, amount: 0, createdBy: "test", status } as never });
  await ot(e1, oct.id, "2026-10-05", "2.50", "APPROVED");
  await ot(e2, oct.id, "2026-10-06", "1.25", "PROCESSED");
  await ot(e3, oct.id, "2026-10-07", "0.10", "APPROVED");
  await ot(e1, oct.id, "2026-10-08", "5", "PENDING");
  await ot(e2, oct.id, "2026-10-09", "3", "REJECTED");
  await ot(e1, sep.id, "2026-09-10", "4", "APPROVED");

  // invoices: October has an issued and a paid invoice that count, and a draft and a cancelled one that do not; September has one issued. One invoice per client per payroll run, so each has its own client.
  const run = (periodId: string, runNumber: number, status: string) => db.payrollRun.create({ data: { organizationId: t.org.id, periodId, runNumber, status, type: "REGULAR", totalEmployerCost: "1" } as never });
  const octRun = await run(oct.id, 1, "APPROVED");
  const sepRun = await run(sep.id, 1, "LOCKED");
  const inv = async (when: string, runId: string, periodId: string, subtotal: number, status: string) => {
    const c = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
    return db.clientInvoice.create({
      data: { organizationId: t.org.id, clientId: c.id, runId, periodId, invoiceNumber: `INV-${uid()}${uid()}`, invoiceDate: day(when), dueDate: day(when), subtotal, vatAmount: subtotal * 0.1, totalAmount: subtotal * 1.1, status, createdBy: "test" } as never,
    });
  };
  await inv("2026-10-05", octRun.id, oct.id, 1_000_000, "ISSUED");
  await inv("2026-10-20", octRun.id, oct.id, 250_000.5, "PAID");
  await inv("2026-10-21", octRun.id, oct.id, 700_000, "DRAFT");
  await inv("2026-10-22", octRun.id, oct.id, 300_000, "CANCELLED");
  await inv("2026-09-10", sepRun.id, sep.id, 900_000, "ISSUED");

  // sickness: E2 has an approved spell on 6 Oct (the day she was absent); E3 has one waiting for approval that day, which does not count
  const medType = await db.employeeDocumentType.create({ data: { organizationId: t.org.id, category: "MEDICAL", code: "SICK_NOTE", name: "Sickness certificate", sensitive: true, standard: false } });
  const spell = async (emp: { id: string }, status: "APPROVED" | "PENDING", start: string, end: string) => {
    const cert = await db.employeeDocument.create({ data: { organizationId: t.org.id, employeeId: emp.id, documentType: "MEDICAL_CERTIFICATE", fileReference: `ref-${uid()}`, uploadedBy: "t", typeId: medType.id } });
    return db.sickSpell.create({
      data: { organizationId: t.org.id, employeeId: emp.id, cycleStart: day("2026-01-01"), cycleEnd: day("2026-12-31"), startDate: day(start), endDate: day(end), workingDays: 1, certificateDocumentId: cert.id, status, recordedBy: "Recorder", recordedByUserId: "recorder-id" },
    });
  };
  await spell(e2, "APPROVED", "2026-10-06", "2026-10-06");
  await spell(e3, "PENDING", "2026-10-06", "2026-10-06");
  return { t, hr, analyst, e: { e1, e2, e3, e4, e5, e6 }, names: [a.name, b.name, n.name, client.name] };
}

type Report = Awaited<ReturnType<typeof productivityReport>>;
const card = (r: Report, id: string) => r.cards.find((c) => c.id === id)!;
const codes = (r: Report) => r.quality.map((q) => q.code);
const detail = (r: Report, id: string, label: string) => card(r, id).details.find((x) => x.label === label)?.value;
const sicknessViews = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "SENSITIVE_VIEW", newValue: { path: ["kind"], equals: "SICKNESS" } } });

describe("who may open the report", () => {
  it("needs analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      if (can(r, "analytics.view")) await expect(productivityReport(t.ctx(r), "2026-10"), r).resolves.toBeTruthy();
      else await expect(productivityReport(t.ctx(r), "2026-10"), r).rejects.toThrow(/permission/);
    }
  });

  it("refuses a month that is not a real one, and opens on the last complete month when none is given", async () => {
    const t = await isolatedOrg();
    await expect(productivityReport(t.ctx("COMPANY_ADMIN"), "2026-13", "2026-10-20")).rejects.toThrow(/month/i);
    expect((await productivityReport(t.ctx("COMPANY_ADMIN"), undefined, "2026-10-20")).month).toBe("2026-09");
  });
});

describe("post coverage", () => {
  it("counts, per site and day, the operatives present up to the approved strength, over the approved strength", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    const c = card(r, "post-coverage");
    // A 5th 3 of 3; A 6th 1 of 3; B 5th 1 of 2; B 12th three present, capped at 2 of 2; the 7th at A had nobody present, late or absent, so it is not a recorded day; N has no strength
    expect(c.value).toBe(70);
    expect(detail(r, "post-coverage", "Operatives covered")).toBe("7");
    expect(detail(r, "post-coverage", "Operatives required")).toBe("10");
    expect(detail(r, "post-coverage", "Sites measured")).toBe("2");
    expect(detail(r, "post-coverage", "Sites left out (no approved strength)")).toBe("1");
    expect(c.previous).toBe(83.3); // September: A 10th 3 of 3 (four present, capped), A 11th 2 of 3 = 5 of 6
    expect(c.status).toBe("WORSE");
  });

  it("flags the site with no approved strength and says the strength is today's", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    expect(codes(r)).toContain("COVERAGE_NO_STRENGTH");
    expect(codes(r)).toContain("COVERAGE_TODAYS_STRENGTH");
  });
});

describe("attendance and absenteeism", () => {
  it("schedules a day when it is present, late, absent or on leave, and not when it is off or suspended", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    // present 8, late 1, absent 3, leave 1 = 13 scheduled; one OFF and one SUSPENDED are not scheduled
    expect(detail(r, "absenteeism-rate", "Scheduled days")).toBe("13");
    expect(detail(r, "absenteeism-rate", "Present")).toBe("8");
    expect(detail(r, "absenteeism-rate", "Late")).toBe("1");
    expect(detail(r, "absenteeism-rate", "Absent")).toBe("3");
    expect(detail(r, "absenteeism-rate", "On approved leave")).toBe("1");
    expect(card(r, "absenteeism-rate").value).toBe(23.1); // 3 / 13
    expect(card(r, "attendance-rate").value).toBe(69.2); // 9 / 13
  });

  it("compares with the previous month, lower absenteeism being better", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    const c = card(r, "absenteeism-rate");
    expect(c.previous).toBe(25); // September: 2 absent of 8 scheduled
    expect(c.status).toBe("BETTER");
    expect(card(r, "attendance-rate").previous).toBe(75);
  });

  it("has a six month trend, oldest first, with no figure for a month with no register", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    const c = card(r, "absenteeism-rate");
    expect(c.trend.map((x) => x.month)).toEqual(["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect(c.trend.map((x) => x.value)).toEqual([null, null, null, null, 25, 23.1]);
  });

  it("with trendMonths: 2 (A8, for the scorecard and the downloads) gives the same figures, the previous month and the targets, and a trend of only two months", async () => {
    const w = await world();
    await setMetricTarget(w.hr, { metricId: "absenteeism-rate", value: "20", effectiveFrom: "2026-01-01" });
    const full = await productivityReport(w.analyst, "2026-10", "2026-11-05", { sickness: false });
    const short = await productivityReport(w.analyst, "2026-10", "2026-11-05", { sickness: false, trendMonths: 2 });
    expect(full.cards.every((c) => c.trend.length === 6)).toBe(true);
    expect(short.cards.every((c) => c.trend.length === 2)).toBe(true);
    for (const c of short.cards) {
      const f = card(full, c.id);
      const { trend: shortTrend, ...rest } = c;
      const { trend: fullTrend, ...fullRest } = f;
      expect(rest, c.id).toEqual(fullRest);
      expect(shortTrend, c.id).toEqual(fullTrend.slice(-2));
    }
  });

  it("is not available, with the reason, when nothing was scheduled", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-07");
    expect(card(r, "absenteeism-rate").value).toBeNull();
    expect(card(r, "absenteeism-rate").notAvailable).toMatch(/no scheduled day/i);
    expect(card(r, "post-coverage").value).toBeNull();
  });
});

describe("absent days inside an approved sick spell", () => {
  it("is shown to someone who may read sickness records: only the approved spell counts, and the read is logged by reference and count", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    expect(detail(r, "absenteeism-rate", "Absent days inside an approved sick spell")).toBe("1");
    const views = await sicknessViews(w.t.org.id);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ entity: "SensitiveList", entityId: "sickness-absence-overlap" });
    expect(views[0].newValue).toMatchObject({ kind: "SICKNESS", count: 1 });
    const text = JSON.stringify(views[0]);
    for (const e of Object.values(w.e)) for (const s of [e.id, e.employeeNumber, e.firstName]) expect(text).not.toContain(s);
  });

  it("is not shown to someone who may open the analytics but not sickness records, and their opening the page logs nothing", async () => {
    const w = await world();
    const roles: Role[] = ["COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPER_ADMIN"];
    const blind = roles.filter((r) => can(r, "analytics.view") && !can(r, "leave.manage"));
    expect(blind.length).toBeGreaterThan(0);
    for (const role of blind) {
      const r = await productivityReport(w.t.ctx(role), "2026-10");
      expect(detail(r, "absenteeism-rate", "Absent days inside an approved sick spell"), role).toMatch(/^Not shown/);
    }
    expect(await sicknessViews(w.t.org.id)).toHaveLength(0);
  });

  it("does not read sickness at all in a month with no absent day", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-08");
    expect(detail(r, "absenteeism-rate", "Absent days inside an approved sick spell")).toBeUndefined();
    expect(await sicknessViews(w.t.org.id)).toHaveLength(0);
  });
});

describe("overtime hours", () => {
  it("adds the hours on approved and processed records dated in the month, exactly, and leaves out pending and rejected ones", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    const c = card(r, "overtime-hours");
    expect(c.value).toBe(3.85); // 2.50 + 1.25 + 0.10
    expect(detail(r, "overtime-hours", "Overtime records")).toBe("3");
    expect(c.previous).toBe(4);
    expect(c.status).toBe("CHANGED"); // neither better nor worse
  });

  it("shows hours per deployed operative over the average deployed at the start and end of the month", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    // deployed on 30 Sep: E1-E4 = 4 (E6 has left); on 31 Oct: E1, E2, E3, E5 = 4 (E4's deployment ended 15 Oct): average 4; 3.85 / 4 = 0.9625 -> 0.96
    expect(detail(r, "overtime-hours", "Average deployed operatives")).toBe("4");
    expect(detail(r, "overtime-hours", "Hours per deployed operative")).toBe("0.96 hours");
  });

  it("warns how many records are still waiting for approval", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    expect(card(r, "overtime-hours").quality.map((q) => q.code)).toContain("OVERTIME_PENDING");
    expect(card(r, "overtime-hours").quality[0].message).toMatch(/1 overtime record is/);
  });

  it("has no target and cannot be given one", async () => {
    const w = await world();
    await expect(setMetricTarget(w.hr, { metricId: "overtime-hours", value: "100", effectiveFrom: "2026-01-01" })).rejects.toThrow(/no target/i);
    expect(Object.keys(TARGETABLE_METRICS)).not.toContain("overtime-hours");
    expect(card(await productivityReport(w.analyst, "2026-10"), "overtime-hours").targetStatus).toBe("NO_TARGET");
  });

  it("is not available in a month with no approved or processed record", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-08");
    expect(card(r, "overtime-hours").value).toBeNull();
    expect(card(r, "overtime-hours").notAvailable).toMatch(/no approved or processed overtime/i);
  });
});

describe("revenue per employee and per deployed operative", () => {
  it("divides the month's invoiced revenue by the average direct headcount, in kobo, rounded half up once", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    // revenue 1,000,000.00 + 250,000.50 (the draft and the cancelled invoice do not count) = 1,250,000.50; headcount 4 on 30 Sep and 5 on 31 Oct (the consultant is not counted): average 4.5
    // 125,000,050 kobo x 2 / 9 = 27,777,788.89 -> 27,777,789 kobo
    expect(detail(r, "revenue-per-employee", "Average direct headcount")).toBe("4.5");
    expect(card(r, "revenue-per-employee").value).toBe(277777.89);
    expect(card(r, "revenue-per-employee").previous).toBe(200000); // September: 900,000.00 over an average of (5 + 4) / 2
    expect(card(r, "revenue-per-employee").status).toBe("BETTER");
  });

  it("divides the same revenue by the average number of employees with an active deployment", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    // 125,000,050 kobo x 2 / 8 = 31,250,012.5 kobo: a half kobo rounds up to 31,250,013
    expect(card(r, "revenue-per-deployed-operative").value).toBe(312500.13);
    expect(card(r, "revenue-per-deployed-operative").previous).toBe(200000);
  });

  it("agrees with the executive dashboard's revenue for the month", async () => {
    const w = await world();
    const dash = await executiveDashboard(w.analyst, "2026-10");
    const revenue = dash.cards.find((c) => c.id === "revenue")!;
    expect(revenue.value).toBe(1250000.5);
  });

  it("warns that a draft invoice is not counted", async () => {
    const w = await world();
    const r = await productivityReport(w.analyst, "2026-10");
    expect(card(r, "revenue-per-employee").quality.map((q) => q.code)).toContain("REVENUE_DRAFTS");
  });

  it("is not available, with the reason, when no invoice was issued or nobody was on the register", async () => {
    const w = await world();
    const none = await productivityReport(w.analyst, "2026-08");
    expect(card(none, "revenue-per-employee").value).toBeNull();
    expect(card(none, "revenue-per-employee").notAvailable).toMatch(/no invoice was issued/i);
    const empty = await productivityReport((await isolatedOrg()).ctx("COMPANY_ADMIN"), "2026-10");
    expect(card(empty, "revenue-per-employee").notAvailable).toMatch(/has not issued an invoice/i);
  });
});

describe("shift fulfilment", () => {
  it("is not available until a strength per shift exists, whatever the data, and says so", async () => {
    const w = await world();
    const c = card(await productivityReport(w.analyst, "2026-10"), "shift-fulfilment");
    expect(c.value).toBeNull();
    expect(c.notAvailable).toMatch(/one approved strength, not one for each shift/);
    await expect(setMetricTarget(w.hr, { metricId: "shift-fulfilment", value: "90", effectiveFrom: "2026-01-01" })).rejects.toThrow(/no target/i);
  });
});

describe("targets", () => {
  it("compare a month's figure with the target in force on its last day, and say only meets or misses", async () => {
    const w = await world();
    await setMetricTarget(w.hr, { metricId: "absenteeism-rate", value: "25", effectiveFrom: "2026-01-01" });
    await setMetricTarget(w.hr, { metricId: "post-coverage", value: "80", effectiveFrom: "2026-01-01" });
    await setMetricTarget(w.hr, { metricId: "revenue-per-employee", value: "300000", effectiveFrom: "2026-11-01" }); // starts after October
    const r = await productivityReport(w.analyst, "2026-10");
    expect(card(r, "absenteeism-rate")).toMatchObject({ target: 25, targetStatus: "MEETS" }); // lower is better: 23.1 <= 25
    expect(card(r, "post-coverage")).toMatchObject({ target: 80, targetStatus: "MISSES" }); // higher is better: 70 < 80
    expect(card(r, "revenue-per-employee")).toMatchObject({ target: null, targetStatus: "NO_TARGET" });
  });

  it("accept only the metrics that have a better direction and a figure, and a percentage no higher than 100", async () => {
    const w = await world();
    for (const id of ["post-coverage", "attendance-rate", "absenteeism-rate", "revenue-per-employee", "revenue-per-deployed-operative"]) expect(Object.keys(TARGETABLE_METRICS), id).toContain(id);
    await expect(setMetricTarget(w.hr, { metricId: "attendance-rate", value: "101", effectiveFrom: "2026-01-01" })).rejects.toThrow(/100/);
  });
});

describe("one company never sees another's figures", () => {
  it("shows nothing from this world in another company's report, and no person, site or client name in this one", async () => {
    const w = await world();
    const other = await productivityReport((await isolatedOrg()).ctx("COMPANY_ADMIN"), "2026-10");
    for (const c of other.cards) expect(c.value, c.id).toBeNull();
    const text = JSON.stringify(await productivityReport(w.analyst, "2026-10"));
    for (const s of [...w.names, "Zzperson", ...Object.values(w.e).flatMap((e) => [e.employeeNumber, e.firstName, e.id])]) expect(text).not.toContain(s);
  });
});
