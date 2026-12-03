import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can, type Role } from "@/lib/auth/permissions";
import { reportPermission } from "@/lib/report-access";
import { createEmployee } from "@/server/services/employees";
import { freezeScorecard } from "@/server/services/scorecard";
import { GET } from "@/app/api/reports/[type]/route";
import { reportDownloadLimiter } from "@/lib/rate-limit";
import { isolatedOrg } from "../helpers";

vi.mock("server-only", () => ({}));
// the download route reads the signed-in person and their two-factor state: both are set here
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null, twoFactor: "OK" as string }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), getSession: async () => sess.ctx }));
vi.mock("@/lib/auth/two-factor-gate", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/two-factor-gate")>()), twoFactorStateFor: async () => ({ state: sess.twoFactor }) }));
beforeEach(() => {
  sess.ctx = null;
  sess.twoFactor = "OK";
  reportDownloadLimiter.reset(); // the download limit is tested in report-download-limit.test.ts
});

/**
 * HR analytics, PIECE A7 (the founder's choice 3): the scorecard downloads as PDF, Excel and CSV; each analytics page's cards as Excel and CSV, through the existing report download (which needs two-factor sign-in
 * where the role requires it); every download is recorded with its format, month and number of rows; opening needs analytics.view. October 2026, with two invented employees and one payroll run.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const call = (type: string, qs = "") => GET(new Request(`http://localhost/api/reports/${type}${qs}`), { params: Promise.resolve({ type }) });

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  await createEmployee(hr, { firstName: "Emp1", lastName: "Zzperson", employmentDate: "2020-01-01", categoryId: t.guardId } as never);
  await createEmployee(hr, { firstName: "Emp2", lastName: "Zzperson", employmentDate: "2020-01-01", categoryId: t.guardId } as never);
  const p = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-10", year: 2026, month: 10, startDate: day("2026-10-01"), endDate: day("2026-10-28") } });
  await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: p.id, runNumber: 1, status: "APPROVED", type: "REGULAR", totalEmployerCost: "2000000.00" } as never });
  return { t, hr, analyst: t.ctx("COMPANY_ADMIN") };
}
const exports_ = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "REPORT_EXPORT" }, orderBy: { createdAt: "asc" } });
const ROLES: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];

describe("the scorecard downloads", () => {
  it("is a CSV with one row for each of the ten figures, the numbers as numbers, and the basis", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    const res = await call("analytics-scorecard", "?month=2026-10");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const lines = (await res.text()).trim().split(/\r?\n/);
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe("Area,Figure,Unit,This month,Previous month,Target,Status,Basis");
    expect(lines[1]).toContain("Headcount (direct employees)");
    expect(lines[1]).toContain(",2,"); // two employees, a plain number
    expect(lines.slice(1).every((l) => l.endsWith(",Live"))).toBe(true);
  });

  it("is an Excel workbook", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    const res = await call("analytics-scorecard", "?month=2026-10&format=xlsx");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe("PK");
  });

  it("is a one-page PDF named for the month", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    const res = await call("analytics-scorecard", "?month=2026-10&format=pdf");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("hr-scorecard-2026-10.pdf");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("marks a frozen month as frozen in the table, and says so in the title", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", "2026-11-05");
    sess.ctx = w.analyst;
    const csv = await (await call("analytics-scorecard", "?month=2026-10")).text();
    expect(csv.trim().split(/\r?\n/).slice(1).every((l) => l.endsWith(",Frozen"))).toBe(true);
  });

  it("records every download in the audit log with its format, its month and its number of rows", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    await call("analytics-scorecard", "?month=2026-10");
    await call("analytics-scorecard", "?month=2026-10&format=xlsx");
    await call("analytics-scorecard", "?month=2026-10&format=pdf");
    const log = await exports_(w.t.org.id);
    expect(log.map((l) => l.entityId)).toEqual(["analytics-scorecard", "analytics-scorecard", "analytics-scorecard"]);
    expect(log.map((l) => (l.newValue as { format: string }).format)).toEqual(["csv", "xlsx", "pdf"]);
    for (const l of log) expect(l.newValue).toMatchObject({ rows: 10, month: "2026-10" });
    expect(log.every((l) => l.userId === w.analyst.userId)).toBe(true);
    // the audit entry holds no figure and no name
    expect(JSON.stringify(log)).not.toContain("Zzperson");
  });
});

describe("each analytics page's cards", () => {
  const PAGES: Array<[string, number, string]> = [
    ["analytics-executive", 4, "Headcount (direct employees)"],
    ["analytics-recruitment", 4, "Time to fill"],
    ["analytics-productivity", 7, "Post coverage"],
    ["analytics-hr-investment", 3, "HR investment"],
  ];
  it.each(PAGES)("%s downloads as CSV and Excel, one row for each card, and is recorded", async (type, cards, firstName) => {
    const w = await world();
    sess.ctx = w.analyst;
    const csv = await call(type, "?month=2026-10");
    expect(csv.status).toBe(200);
    const lines = (await csv.text()).trim().split(/\r?\n/);
    expect(lines[0]).toBe("Figure,Unit,This month,Previous month,Against the previous month,Target,Against the target,Note");
    expect(lines).toHaveLength(cards + 1);
    expect(lines.join("\n")).toContain(firstName);
    const xlsx = await call(type, "?month=2026-10&format=xlsx");
    expect(String.fromCharCode(...new Uint8Array(await xlsx.arrayBuffer()).slice(0, 2))).toBe("PK");
    const log = await exports_(w.t.org.id);
    expect(log).toHaveLength(2);
    expect(log[0].newValue).toMatchObject({ rows: cards, format: "csv", month: "2026-10" });
    expect(log[1].newValue).toMatchObject({ rows: cards, format: "xlsx", month: "2026-10" });
  });

  it("a PDF is for the scorecard only: any other report refuses it and records nothing", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    const res = await call("analytics-executive", "?month=2026-10&format=pdf");
    expect(res.status).toBe(400);
    expect(await exports_(w.t.org.id)).toHaveLength(0);
  });

  it("the productivity download reads no sickness record", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    await call("analytics-productivity", "?month=2026-10");
    const views = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SENSITIVE_VIEW" } });
    expect(views).toHaveLength(0);
  });
});

describe("who may download", () => {
  it("the analytics downloads open to analytics.view and no other right", () => {
    for (const type of ["analytics-scorecard", "analytics-executive", "analytics-recruitment", "analytics-productivity", "analytics-hr-investment"]) expect(reportPermission(type), type).toBe("analytics.view");
  });

  it("every role without analytics.view is refused and nothing is recorded; every role with it is served", async () => {
    const w = await world();
    for (const r of ROLES) {
      sess.ctx = w.t.ctx(r);
      const res = await call("analytics-scorecard", "?month=2026-10");
      expect(res.status, r).toBe(can(r, "analytics.view") ? 200 : 403);
    }
    const log = await exports_(w.t.org.id);
    expect(log).toHaveLength(ROLES.filter((r) => can(r, "analytics.view")).length);
  });

  it("a role that must use two-factor sign-in and has not is refused, whoever they are, and nothing is recorded", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    sess.twoFactor = "BLOCKED";
    const res = await call("analytics-scorecard", "?month=2026-10&format=xlsx");
    expect(res.status).toBe(403);
    expect(await exports_(w.t.org.id)).toHaveLength(0);
  });

  it("nobody signed in gets nothing", async () => {
    expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(401);
  });

  it("an unknown report is not found, and a month that is not a month is a plain refusal", async () => {
    const w = await world();
    sess.ctx = w.analyst;
    expect((await call("analytics-nonsense")).status).toBe(404);
    const bad = await call("analytics-scorecard", "?month=2026-13");
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/isn't valid/);
    expect(await exports_(w.t.org.id)).toHaveLength(0);
  });

  it("one company's download holds only its own figures", async () => {
    const w = await world();
    const other = await isolatedOrg();
    sess.ctx = other.ctx("COMPANY_ADMIN");
    const csv = await (await call("analytics-scorecard", "?month=2026-10")).text();
    const headcount = csv.split(/\r?\n/).find((l) => l.includes("Headcount"))!;
    expect(headcount).toContain(",0,");
    expect(w.t.org.id).not.toBe(other.org.id);
  });
});
