import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { reportDownloadLimiter } from "@/lib/rate-limit";
import { GET } from "@/app/api/payroll/controls-report/route";
import { buildExportContent, exportPdfLines } from "@/server/services/payroll-controls-export";
import { controlsReport } from "@/server/services/payroll-controls-report";
import { designateOwner } from "@/server/services/tenant-owner";
import { isolatedOrg, uid } from "../helpers";

vi.mock("server-only", () => ({}));
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null, twoFactor: "OK" as string }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), getSession: async () => sess.ctx }));
vi.mock("@/lib/auth/two-factor-gate", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/two-factor-gate")>()), twoFactorStateFor: async () => ({ state: sess.twoFactor }) }));
beforeEach(() => {
  sess.ctx = null;
  sess.twoFactor = "OK";
  reportDownloadLimiter.reset();
});

/**
 * The founder's decisions of 2026-12-11 on the payroll governance report: only the Company Administrator and the Auditor may view or download it, as a PDF or an Excel workbook,
 * with exactly the on-screen permission checked on the server; no bank, tax or pension identifier or contact detail in a download; every download recorded; the period chosen is the
 * period exported. Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const SENSITIVE = ["0123456789", "TIN-778899", "PEN100200300"];

async function person(orgId: string, role: Ctx["role"], label: string, extra: Record<string, unknown> = {}) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@export.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", ...extra } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

/** A company with an owner, an auditor, a payroll person, an outsourced accountant, a July payroll with every step recorded, an overdue sole-operator review, a waiver and a finding. */
async function world() {
  const t = await isolatedOrg();
  const owner = await person(t.org.id, "COMPANY_ADMIN", "owner");
  const auditor = await person(t.org.id, "AUDITOR", "auditor");
  const payroll = await person(t.org.id, "PAYROLL_ADMIN", "payroll");
  const finance = await person(t.org.id, "FINANCE", "finance");
  await person(t.org.id, "SUPER_ADMIN", "platform");
  await person(t.org.id, "FINANCE", "outsourced", { external: true, accessEndsOn: day("2099-01-01") });
  await designateOwner(owner, owner.userId, true);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({
    data: {
      organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "PAID", employeeCount: 0, taxRuleVersion: "test",
      calculatedBy: payroll.name, calculatedAt: new Date("2026-12-01T09:00:00Z"), preparedByUserIds: [payroll.userId], calculationCount: 1,
      reviewedBy: finance.name, reviewedByUserId: finance.userId, reviewedAt: new Date("2026-12-02T09:30:00Z"),
      approvedBy: owner.name, approvedByUserId: owner.userId, approvedAt: new Date("2026-12-03T10:15:00Z"),
    },
  });
  const run2 = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 2, status: "RECONCILED", employeeCount: 0, taxRuleVersion: "test", approvedBy: owner.name, approvedByUserId: owner.userId, approvedAt: new Date("2026-12-04T10:15:00Z"), tieOutBy: finance.name, tieOutByUserId: finance.userId, tieOutAt: new Date("2026-12-05T11:45:00Z") },
  });
  await db.approvalException.create({
    data: { organizationId: t.org.id, runId: run.id, requestedByUserId: owner.userId, requestedBy: owner.name, requestedAt: new Date("2026-11-28T09:00:00Z"), reason: "Only person who runs payroll.", acknowledgement: "I understand.", controlUserCount: 1, calculationCount: 1, status: "USED", usedAt: new Date("2026-11-28T10:00:00Z"), reviewStatus: "OUTSTANDING", reviewDueOn: "2026-12-04" },
  });
  await db.reconciliationWaiver.create({
    data: { organizationId: t.org.id, runId: run.id, status: "APPROVED", live: true, requestedBy: "Finance Person", requestedByUserId: "u1", requestedAt: new Date("2026-12-01T09:00:00Z"), reason: "Bank file one kobo out.", payslipTotal: "200000.00", bankTotal: "200000.01", differenceTotal: "0.01", materialityThreshold: "10000.00", unexplained: "0.00", missingFigures: [], decidedBy: "Payroll Person", decidedByUserId: "u2", decidedAt: new Date("2026-12-02T09:00:00Z"), followUpDueOn: "2026-12-30", followUpStatus: "OPEN" },
  });
  await db.reconciliationFinding.create({ data: { organizationId: t.org.id, runId: run2.id, category: "DUPLICATE_PAYMENT", description: "One person paid twice.", status: "OPEN", raisedBy: "Finance Person", raisedByUserId: "u1", raisedAt: new Date("2026-12-03T09:00:00Z") } });
  // an old staff change: inside 365 days, outside 30
  await db.auditLog.create({ data: { organizationId: t.org.id, userId: owner.userId, userName: owner.name, action: "PAYROLL_SMALL_COMPANY_CHANGED", entity: "Organization", entityId: t.org.id, oldValue: { count: 1, eligible: true }, newValue: { before: { count: 1, eligible: true }, after: { count: 2, eligible: true }, cause: "user created" }, createdAt: new Date("2026-03-01T09:00:00Z") } });
  // sensitive details that live elsewhere in the company and must never reach a download
  await db.employee.create({ data: { organizationId: t.org.id, employeeNumber: "EXP-00001", firstName: "Ada", lastName: "Invented", employmentDate: day("2020-01-01"), categoryId: t.guardId, bankName: "Invented Bank", accountNumber: SENSITIVE[0], taxId: SENSITIVE[1], pensionPin: SENSITIVE[2] } });
  return { t, owner, auditor, payroll, finance, run, run2 };
}

const call = (qs = "") => GET(new Request(`http://localhost/api/payroll/controls-report${qs}`));
const exportsOf = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "PAYROLL_CONTROLS_REPORT_EXPORT" }, orderBy: { createdAt: "asc" } });
async function workbook(res: Response) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as never);
  return wb;
}
const cells = (ws: ExcelJS.Worksheet) => {
  const rows: unknown[][] = [];
  ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
  return rows;
};

describe("who may open or download the governance report", () => {
  it("lets the Company Administrator view and download it as a PDF and as an Excel workbook", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const pdf = await call("?format=pdf&days=90");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    const xlsx = await call("?format=xlsx&days=90");
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    expect(xlsx.headers.get("cache-control")).toBe("no-store");
    expect((await controlsReport(w.owner, 90)).company).toBeTruthy();
  }, 120_000);

  it("lets the Auditor view and download it, and the Auditor stays read-only", async () => {
    const w = await world();
    sess.ctx = w.auditor;
    expect((await call("?format=pdf")).status).toBe(200);
    expect((await call("?format=xlsx")).status).toBe(200);
    expect((await controlsReport(w.auditor, 90)).company).toBeTruthy();
    for (const p of ["payroll.run", "payroll.review", "payroll.approve", "payroll.lock", "payment.manage", "users.manage", "tenant.owner.manage", "reconciliation.waiver", "reconciliation.finding.raise"] as const) {
      expect(can("AUDITOR", p), p).toBe(false);
    }
  }, 120_000);

  it("refuses the Payroll Administrator, Finance, HR, Operations and the Platform Super Admin on the page's service AND on both downloads", async () => {
    const w = await world();
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "HR_ADMIN", "OPERATIONS", "SUPER_ADMIN", "EMPLOYEE"] as const) {
      const who = w.t.ctx(role, null, 7);
      await expect(controlsReport(who, 90), `${role} on the service`).rejects.toThrow();
      sess.ctx = who;
      for (const f of ["pdf", "xlsx"]) expect((await call(`?format=${f}`)).status, `${role} ${f}`).toBe(403);
    }
    expect(await exportsOf(w.t.org.id)).toHaveLength(0);
  }, 120_000);

  it("refuses somebody who is signed out (401), and somebody whose role needs two-factor sign-in and has none (403), before anything is built", async () => {
    const w = await world();
    sess.ctx = null;
    expect((await call("?format=pdf")).status).toBe(401);
    sess.ctx = w.owner;
    sess.twoFactor = "BLOCKED";
    expect((await call("?format=xlsx")).status).toBe(403);
    expect(await exportsOf(w.t.org.id)).toHaveLength(0);
  }, 120_000);

  it("cannot be bypassed by a direct call: the company comes only from the session, a made-up format or company is ignored or refused", async () => {
    const a = await world();
    const b = await world();
    sess.ctx = b.owner;
    const res = await call(`?format=xlsx&orgId=${a.t.org.id}&organizationId=${a.t.org.id}`);
    expect(res.status).toBe(200);
    const wb = await workbook(res);
    const text = JSON.stringify(wb.worksheets.map(cells));
    expect(text).not.toContain(a.t.org.name);
    expect(text).toContain(b.t.org.name);
    expect((await call("?format=csv")).status).toBe(400);
    expect((await call("")).status).toBe(400);
    expect((await exportsOf(a.t.org.id))).toHaveLength(0);
  }, 120_000);

  it("counts one allowance of downloads per person, like every other report download", async () => {
    const w = await world();
    sess.ctx = w.owner;
    for (let i = 0; i < 10; i++) expect((await call("?format=xlsx")).status).toBe(200);
    expect((await call("?format=xlsx")).status).toBe(429);
  }, 180_000);
});

describe("what the Excel workbook holds", () => {
  it("has the control summary, the user responsibilities, the staff changes, the payroll runs, the exceptions and waivers and the outstanding reviews, each with a filter and real dates and numbers", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx&days=90"));
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Control summary", "User responsibilities", "Staff changes", "Payroll runs", "Exceptions and waivers", "Outstanding reviews"]);
    for (const name of ["User responsibilities", "Staff changes", "Payroll runs", "Exceptions and waivers", "Outstanding reviews"]) expect(wb.getWorksheet(name)!.autoFilter, name).toBeTruthy();
    // a date is a real date with a date format, not text
    const runs = wb.getWorksheet("Payroll runs")!;
    const af = runs.autoFilter as unknown;
    const startRow = typeof af === "string" ? Number(af.match(/\d+/)![0]) : (af as { from: { row: number } }).from.row;
    const header = (runs.getRow(startRow).values as string[]).slice(1);
    const approvedCol = header.findIndex((h) => /approved at/i.test(h)) + 1;
    expect(approvedCol).toBeGreaterThan(0);
    const cell = runs.getRow(startRow + 1).getCell(approvedCol);
    expect(cell.value).toBeInstanceOf(Date);
    expect(cell.numFmt).toMatch(/yyyy/);
  }, 120_000);

  it("shows the company, the period, who generated it, who can run payroll and why somebody is not counted", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx&days=90"));
    const summary = JSON.stringify(cells(wb.getWorksheet("Control summary")!));
    expect(summary).toContain(w.owner.name);
    expect(summary).toMatch(/Last 90 days/);
    expect(summary).toMatch(/overdue/i);
    const people = cells(wb.getWorksheet("User responsibilities")!);
    const flat = JSON.stringify(people);
    // since 2026-12-31 the platform administrator can run payroll, so it is listed, and it is still never counted
    const platformRows = people.filter((r) => r.includes("Platform"));
    expect(platformRows).toHaveLength(1);
    expect(platformRows[0]).toContain("No");
    expect(flat).toMatch(/External person/);
    const counted = people.filter((r) => r.includes("Yes")).length;
    expect(counted).toBe(3); // owner, payroll and finance: not the outsourced accountant, not the platform administrator
    expect(flat).toContain("Run payroll");
  }, 120_000);

  it("lists the sole-operator review, the waiver and the finding together, and the open reviews and follow-ups separately", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx&days=90"));
    const cases = JSON.stringify(cells(wb.getWorksheet("Exceptions and waivers")!));
    expect(cases).toMatch(/Sole-operator approval/);
    expect(cases).toMatch(/Reconciliation waiver/);
    expect(cases).toMatch(/Critical finding/);
    expect(cases).toMatch(/2026-07 run 1/);
    const open = JSON.stringify(cells(wb.getWorksheet("Outstanding reviews")!));
    expect(open).toMatch(/Overdue/);
    expect(open).toMatch(/Waiver follow-up/);
  }, 120_000);

  it("carries only the chosen period: 30 days leaves out a staff change from March that 365 days includes", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const rowsOf = async (qs: string) => cells((await workbook(await call(qs))).getWorksheet("Staff changes")!).length;
    const narrow = await rowsOf("?format=xlsx&days=30");
    const wide = await rowsOf("?format=xlsx&days=365");
    expect(wide).toBe(narrow + 1);
  }, 120_000);
});

describe("the two-person route in the downloads (founder decision D3)", () => {
  const EXAMINED = "Examined the register, the variance explanations and the net pay list; all agreed.";
  async function withTwoPerson() {
    const w = await world();
    const period = await db.payrollPeriod.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    const run = await db.payrollRun.create({
      data: { organizationId: w.t.org.id, periodId: period.id, runNumber: 3, status: "APPROVED", employeeCount: 0, taxRuleVersion: "test", calculatedBy: "Rita Preparer", calculatedAt: new Date("2026-12-06T09:00:00Z"), reviewedBy: "Rita Preparer", selfReviewed: true, approvedBy: "Ade Approver", approvedAt: new Date("2026-12-07T09:00:00Z") },
    });
    await db.auditLog.create({ data: { organizationId: w.t.org.id, userId: w.owner.userId, userName: "Ade Approver", action: "PAYROLL_APPROVAL", entity: "PayrollRun", entityId: run.id, newValue: { reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED }, createdAt: new Date("2026-12-07T09:00:00Z") } });
    return w;
  }

  it("names the payroll, who prepared it, who approved it and what they examined, labelled as a compensating control, in the workbook and the PDF", async () => {
    const w = await withTwoPerson();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx&days=90"));
    const cases = JSON.stringify(cells(wb.getWorksheet("Exceptions and waivers")!));
    expect(cases).toMatch(/Two-person approval/);
    expect(cases).toMatch(/Ade Approver/);
    expect(cases).toMatch(/Rita Preparer/);
    expect(cases).toContain(EXAMINED);
    expect(cases).toMatch(/compensating control, not independent review/i);
    const summary = JSON.stringify(cells(wb.getWorksheet("Control summary")!));
    expect(summary).toMatch(/Payrolls approved on the two-person route/);
    const report = await controlsReport(w.owner, 90, new Date("2026-12-11T10:00:00Z"), { rows: 1000 });
    const text = exportPdfLines(buildExportContent(report, { generatedBy: w.owner.name, generatedByRole: "COMPANY_ADMIN", generatedAt: new Date("2026-12-11T10:00:00Z") })).join("\n");
    expect(text).toMatch(/Two-person approval/);
    expect(text).toMatch(/not independent review/i);
  }, 120_000);

  it("changes the reference of the download, because the content changed", async () => {
    const w = await world();
    const now = new Date("2026-12-11T10:00:00Z");
    const meta = { generatedBy: w.owner.name, generatedByRole: "COMPANY_ADMIN", generatedAt: now };
    const before = buildExportContent(await controlsReport(w.owner, 90, now, { rows: 1000 }), meta).reference;
    const period = await db.payrollPeriod.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    const run = await db.payrollRun.create({ data: { organizationId: w.t.org.id, periodId: period.id, runNumber: 3, status: "APPROVED", employeeCount: 0, taxRuleVersion: "test", selfReviewed: true, approvedBy: "Ade Approver" } });
    await db.auditLog.create({ data: { organizationId: w.t.org.id, userId: w.owner.userId, userName: "Ade Approver", action: "PAYROLL_APPROVAL", entity: "PayrollRun", entityId: run.id, newValue: { reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED }, createdAt: new Date("2026-12-07T09:00:00Z") } });
    const after = buildExportContent(await controlsReport(w.owner, 90, now, { rows: 1000 }), meta).reference;
    expect(after).not.toBe(before);
  }, 120_000);
});

describe("what the PDF holds", () => {
  it("names the company and the period, the payroll runs with their approval and reconciliation times, the responsibilities, the exceptions and waivers, and how it was generated", async () => {
    const w = await world();
    const report = await controlsReport(w.owner, 90, new Date("2026-12-11T10:00:00Z"), { rows: 1000 });
    const lines = exportPdfLines(buildExportContent(report, { generatedBy: w.owner.name, generatedByRole: "COMPANY_ADMIN", generatedAt: new Date("2026-12-11T10:00:00Z") }));
    const text = lines.join("\n");
    expect(text).toContain(report.company);
    expect(text).toMatch(/Last 90 days/);
    expect(text).toMatch(/2026-07 run 1/);
    expect(text).toMatch(/Approved 03 Dec 2026 11:15/); // 10:15 UTC is 11:15 in West Africa
    expect(text).toMatch(/Reconciled 05 Dec 2026 12:45/);
    expect(text).toMatch(/Run payroll/);
    expect(text).toMatch(/Sole-operator approval/);
    expect(text).toMatch(/Reconciliation waiver/);
    expect(text).toMatch(new RegExp(`Generated by ${w.owner.name}`));
    expect(text).toMatch(/Report reference [0-9a-f]{16}/);
  }, 120_000);

  it("is a real PDF of at least one page", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const bytes = Buffer.from(await (await call("?format=pdf")).arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
  }, 120_000);
});

describe("what a download must never contain", () => {
  it("has no bank, tax, pension or national identifier, and no e-mail address, in the workbook or the PDF text", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx&days=365"));
    const dump = JSON.stringify(wb.worksheets.map(cells));
    for (const s of SENSITIVE) expect(dump).not.toContain(s);
    expect(dump).not.toMatch(/@/);
    const report = await controlsReport(w.owner, 365, new Date(), { rows: 1000 });
    const text = exportPdfLines(buildExportContent(report, { generatedBy: w.owner.name, generatedByRole: "COMPANY_ADMIN", generatedAt: new Date() })).join("\n");
    for (const s of SENSITIVE) expect(text).not.toContain(s);
    expect(text).not.toMatch(/@/);
    expect(dump + text).not.toMatch(/bank account|account number|\bBVN\b|\bNIN\b|\bTIN\b|pension pin/i);
  }, 120_000);
});

describe("every download is recorded", () => {
  it("records who, when, the format, the period and a reference to the content, and nothing for a refused call", async () => {
    const w = await world();
    sess.ctx = w.owner;
    await call("?format=pdf&days=30");
    sess.ctx = w.auditor;
    await call("?format=xlsx&days=365");
    sess.ctx = w.t.ctx("PAYROLL_ADMIN", null, 7);
    await call("?format=xlsx&days=365");
    const rows = await exportsOf(w.t.org.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ userId: w.owner.userId, userName: w.owner.name, entity: "PayrollControlsReport" });
    expect(rows[0].createdAt).toBeInstanceOf(Date);
    expect(rows[0].newValue).toMatchObject({ format: "pdf", days: 30, reference: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect((rows[0].newValue as { periodFrom: string; periodTo: string }).periodFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(rows[1]).toMatchObject({ userId: w.auditor.userId });
    expect(rows[1].newValue).toMatchObject({ format: "xlsx", days: 365 });
  }, 120_000);

  it("gives the same reference for the same records and a different one once they change, and puts it in the file so it can be matched to the record", async () => {
    const w = await world();
    sess.ctx = w.owner;
    await call("?format=xlsx&days=90");
    await call("?format=xlsx&days=90");
    await db.reconciliationFinding.updateMany({ where: { organizationId: w.t.org.id }, data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: "Admin", resolvedByUserId: "u9", resolution: "Checked." } });
    const res = await call("?format=xlsx&days=90");
    const rows = await exportsOf(w.t.org.id);
    const refs = rows.map((r) => (r.newValue as { reference: string }).reference);
    expect(refs[0]).toBe(refs[1]);
    expect(refs[2]).not.toBe(refs[0]);
    const wb = await workbook(res);
    expect(JSON.stringify(cells(wb.getWorksheet("Control summary")!))).toContain(refs[2].slice(0, 16));
  }, 180_000);

  it("protects every worksheet against editing", async () => {
    const w = await world();
    sess.ctx = w.owner;
    const wb = await workbook(await call("?format=xlsx"));
    for (const ws of wb.worksheets) expect((ws as unknown as { sheetProtection?: unknown }).sheetProtection, ws.name).toBeTruthy();
  }, 120_000);
});
