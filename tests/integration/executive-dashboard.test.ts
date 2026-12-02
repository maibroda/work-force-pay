import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";

import { createEmployee } from "@/server/services/employees";
import { attritionReport } from "@/server/services/attrition";
import { executiveDashboard } from "@/server/services/hr-metrics";
import { isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A1: the executive dashboard (Analytics > Executive dashboard). Headcount, turnover, workforce cost and invoiced revenue for a month, each with the
 * previous month, the change, a six-month trend and its data-quality warnings, using only what the system already records. Read-only; needs analytics.view. A figure built on
 * missing data is "not available" with the reason, never a number. All people and amounts below are invented.
 *
 * The month is October 2026 (previous: September). Direct employees (permanent, fixed-term, probation, casual) are counted; the consultant and the intern are listed apart.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");
  const mk = (name: string, employmentDate: string) => createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate, categoryId: t.officeId } as never);
  const contract = (emp: { id: string }, type: "PERMANENT" | "CONSULTANT" | "INTERNSHIP", startDate: string) =>
    db.employmentContract.create({ data: { organizationId: t.org.id, contractNumber: `C-${uid()}${uid()}`, employeeId: emp.id, type, jobTitle: "Role", createdBy: "test", startDate: day(startDate) } });

  // six permanent employees since 2020; P5 resigns and P6 retires in October; P4 has an exit waiting for approval
  const p: Awaited<ReturnType<typeof mk>>[] = [];
  for (let i = 1; i <= 6; i++) {
    const e = await mk(`Perm${i}`, "2020-01-01");
    await contract(e, "PERMANENT", "2020-01-01");
    p.push(e);
  }
  await mk("Nocontract", "2022-01-01");
  const consultant = await mk("Consultant", "2025-01-01");
  await contract(consultant, "CONSULTANT", "2025-01-01");
  const intern = await mk("Intern", "2026-09-01");
  await contract(intern, "INTERNSHIP", "2026-09-01");
  const odd = await mk("Odd", "2021-01-01"); // marked as having left but with no exit date
  await db.employee.update({ where: { id: odd.id }, data: { status: "TERMINATED" } });

  const exit = async (emp: { id: string }, exitType: string, lwd: string, status: "APPROVED" | "PENDING", reasonCategory: string | null, gone = status === "APPROVED") => {
    await db.exitRecord.create({ data: { organizationId: t.org.id, employeeId: emp.id, exitType, noticeDate: day(lwd), lastWorkingDate: day(lwd), reason: "Not used", status, initiatedBy: "test", reasonCategory } as never });
    if (gone) await db.employee.update({ where: { id: emp.id }, data: { exitDate: day(lwd), status: exitType === "RESIGNATION" ? "RESIGNED" : "EXITED" } });
  };
  await exit(p[4], "RESIGNATION", "2026-10-15", "APPROVED", "BETTER_PAY");
  await exit(p[5], "RETIREMENT", "2026-10-20", "APPROVED", null); // no reason recorded
  await exit(consultant, "END_OF_CONTRACT", "2026-10-10", "APPROVED", "CONTRACT_END");
  await exit(p[3], "RESIGNATION", "2026-10-25", "PENDING", "BETTER_PAY");

  // payroll: October has an approved regular run, a paid supplementary run, and a draft and a superseded run that must not count; September has a locked run
  const period = async (month: number) => db.payrollPeriod.create({ data: { organizationId: t.org.id, name: `2026-${month}`, year: 2026, month, startDate: day(`2026-${String(month).padStart(2, "0")}-01`), endDate: day(`2026-${String(month).padStart(2, "0")}-28`) } });
  const run = (periodId: string, runNumber: number, status: string, cost: string, type = "REGULAR") => db.payrollRun.create({ data: { organizationId: t.org.id, periodId, runNumber, status, type, totalEmployerCost: cost } as never });
  const oct = await period(10);
  const sep = await period(9);
  await run(oct.id, 1, "APPROVED", "1000000.50");
  await run(oct.id, 2, "PAID", "50000.25", "SUPPLEMENTARY");
  await run(oct.id, 3, "DRAFT", "999999.00");
  await run(oct.id, 4, "SUPERSEDED", "888888.00");
  const sepRun = await run(sep.id, 1, "LOCKED", "900000.00");
  const octRun = await db.payrollRun.findFirstOrThrow({ where: { periodId: oct.id, runNumber: 1 } });

  // invoices: October has an issued and a paid invoice that count, and a draft and a cancelled one that do not; September has one issued
  // the system allows one invoice per client per payroll run, so each invoice here is for its own client
  const inv = async (when: string, runId: string, periodId: string, subtotal: number, status: string) => {
    const client = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
    return db.clientInvoice.create({
      data: { organizationId: t.org.id, clientId: client.id, runId, periodId, invoiceNumber: `INV-${uid()}${uid()}`, invoiceDate: day(when), dueDate: day(when), subtotal, vatAmount: subtotal * 0.1, totalAmount: subtotal * 1.1, status, createdBy: "test" } as never,
    });
  };
  await inv("2026-10-05", octRun.id, oct.id, 2_000_000, "ISSUED");
  await inv("2026-10-20", octRun.id, oct.id, 500_000.5, "PAID");
  await inv("2026-10-21", octRun.id, oct.id, 700_000, "DRAFT");
  await inv("2026-10-22", octRun.id, oct.id, 300_000, "CANCELLED");
  await inv("2026-09-10", sepRun.id, sep.id, 1_000_000, "ISSUED");
  return { t, hr, analyst };
}

const card = (r: Awaited<ReturnType<typeof executiveDashboard>>, id: string) => r.cards.find((c) => c.id === id)!;
const codes = (r: Awaited<ReturnType<typeof executiveDashboard>>) => r.quality.map((q) => q.code);

describe("who may open it", () => {
  it("needs analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      if (can(r, "analytics.view")) await expect(executiveDashboard(t.ctx(r), "2026-10"), r).resolves.toBeTruthy();
      else await expect(executiveDashboard(t.ctx(r), "2026-10"), r).rejects.toThrow(/permission/);
    }
  });

  it("refuses a month that is not a real one", async () => {
    const t = await isolatedOrg();
    await expect(executiveDashboard(t.ctx("COMPANY_ADMIN"), "2026-13")).rejects.toThrow(/month/i);
  });
});

describe("headcount", () => {
  it("counts direct employees at the month end, lists consultants and interns apart, and compares with the month before", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    const c = card(r, "headcount");
    expect(c.value).toBe(5); // P1 to P4 and the one with no contract; the two leavers, the consultant who left and the unplaceable one are not counted
    expect(c.previous).toBe(7); // end of September: P1 to P6 and the one with no contract
    expect(c.change).toBe(-2);
    expect(c.status).toBe("CHANGED"); // headcount takes no side
    expect(c.details.map((x) => `${x.label}: ${x.value}`).join(" | ")).toMatch(/consultants and interns: 1/i);
    expect(c.trend).toHaveLength(6);
    expect(c.trend.at(-1)).toEqual({ month: "2026-10", value: 5 });
  });

  it("warns, never silently: someone with no contract has no known type, someone marked as gone has no exit date, and outsourced staff cannot be separated", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    expect(codes(r)).toEqual(expect.arrayContaining(["UNKNOWN_TYPE", "STATUS_WITHOUT_EXIT_DATE", "OUTSOURCED_NOT_SEPARABLE"]));
    expect(r.quality.find((q) => q.code === "UNKNOWN_TYPE")!.message).toMatch(/\b1\b/);
    expect(r.quality.find((q) => q.code === "STATUS_WITHOUT_EXIT_DATE")!.message).toMatch(/\b1\b/);
  });

  it("reconciles with the Attrition report: the all-employees figures are the same, and the note says which is which", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    const a = await attritionReport(w.analyst, "2026-10-01", "2026-10-31");
    expect(r.reconciliation.allEmployeesClosing).toBe(a.headcountEnd);
    expect(r.reconciliation.allEmployeesClosing).toBe(6); // 5 direct + the intern
    expect(r.reconciliation.allEmployeesLeavers).toBe(a.leavers);
    expect(r.reconciliation.allEmployeesLeavers).toBe(3);
    expect(r.reconciliation.directClosing).toBe(5);
    expect(r.reconciliation.separateClosing).toBe(1);
  });
});

describe("turnover", () => {
  it("is leavers (approved exits of direct employees in the month) over the average headcount, with retirement counted as voluntary", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    const c = card(r, "turnover");
    // leavers: the resignation and the retirement (the consultant is not a direct employee; the pending exit is not approved). Average headcount (7 + 5) / 2 = 6.
    expect(c.value).toBe(33.3);
    expect(c.previous).toBe(0);
    expect(c.change).toBe(33.3);
    expect(c.changePct).toBeNull(); // the month before was zero: no percentage
    expect(c.status).toBe("WORSE"); // lower is better
    const labels = Object.fromEntries(c.details.map((x) => [x.label, x.value]));
    expect(labels["Leavers"]).toBe("2");
    expect(labels["Voluntary"]).toBe("2");
    expect(labels["Involuntary"]).toBe("0");
    expect(labels["Average headcount"]).toBe("6");
    expect(labels["Annualised rate"]).toBe("392.5%"); // 33.33 x 365 / 31
  });

  it("agrees with the Attrition report on what is voluntary: the same shared rule, retirement included", async () => {
    const w = await world();
    const a = await attritionReport(w.analyst, "2026-10-01", "2026-10-31");
    expect(a.voluntary).toBe(2); // resignation and retirement
    expect(a.other).toBe(1); // the consultant's end of contract
  });

  it("warns about a leaver with no reason recorded and about an exit still waiting for approval, and counts neither silently", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    expect(codes(r)).toEqual(expect.arrayContaining(["EXIT_REASON_MISSING", "EXITS_PENDING"]));
    expect(r.quality.find((q) => q.code === "EXITS_PENDING")!.message).toMatch(/\b1\b/);
  });
});

describe("workforce cost", () => {
  it("adds the employer cost of the month's approved, locked or paid payrolls, regular and supplementary, and never a draft or a superseded one", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    const c = card(r, "workforce-cost");
    expect(c.value).toBe(1_050_000.75); // 1,000,000.50 approved + 50,000.25 paid supplementary
    expect(c.previous).toBe(900_000);
    expect(c.status).toBe("CHANGED");
    expect(c.details.map((x) => x.value).join(" ")).toContain("175,000.13"); // per head: 1,050,000.75 / 6, half up
  });

  it("warns that an approved payroll is not yet locked", async () => {
    const w = await world();
    expect(codes(await executiveDashboard(w.analyst, "2026-10"))).toContain("COST_NOT_FINAL");
    expect(codes(await executiveDashboard(w.analyst, "2026-09"))).not.toContain("COST_NOT_FINAL");
  });

  it("shows no number, and says why, for a month with no approved payroll", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-08");
    const c = card(r, "workforce-cost");
    expect(c.value).toBeNull();
    expect(c.notAvailable).toMatch(/no approved payroll for this month/i);
    expect(c.status).toBe("UNKNOWN");
  });
});

describe("invoiced revenue", () => {
  it("adds the subtotal, before VAT, of issued, partly paid and paid invoices dated in the month, and not drafts or cancelled ones", async () => {
    const w = await world();
    const r = await executiveDashboard(w.analyst, "2026-10");
    const c = card(r, "revenue");
    expect(c.value).toBe(2_500_000.5);
    expect(c.previous).toBe(1_000_000);
    expect(c.status).toBe("BETTER"); // higher is better
    expect(codes(r)).toContain("REVENUE_DRAFTS");
    expect(c.trend.find((x) => x.month === "2026-09")!.value).toBe(1_000_000);
    expect(c.trend.find((x) => x.month === "2026-05")!.value).toBeNull();
  });

  it("shows no number for a company that has never issued an invoice, rather than a zero", async () => {
    const t = await isolatedOrg();
    const c = card(await executiveDashboard(t.ctx("COMPANY_ADMIN"), "2026-10"), "revenue");
    expect(c.value).toBeNull();
    expect(c.notAvailable).toMatch(/invoice/i);
  });
});

describe("one company never sees another's figures", () => {
  it("an empty company next to a full one shows nothing of it", async () => {
    await world();
    const other = await isolatedOrg();
    const r = await executiveDashboard(other.ctx("COMPANY_ADMIN"), "2026-10");
    expect(card(r, "headcount").value).toBe(0);
    expect(card(r, "workforce-cost").value).toBeNull();
    expect(card(r, "revenue").value).toBeNull();
    expect(card(r, "turnover").value).toBeNull(); // nobody on the register: no rate
  });
});

describe("what it never shows", () => {
  it("holds no name, no employee number and no individual figure, and claims no target or cause", async () => {
    const w = await world();
    const text = JSON.stringify(await executiveDashboard(w.analyst, "2026-10"));
    expect(text).not.toMatch(/Zzperson|Perm\d|Nocontract|Consultant\b.*Zzperson/);
    expect(text).not.toMatch(/\bcaused\b|\bon target\b|\bon track\b/i);
  });
});
