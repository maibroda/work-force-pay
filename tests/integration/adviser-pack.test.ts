import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import type { PolicyRef } from "@/lib/policy-register";
import type { ApprovedValues } from "@/lib/policy-values";
import { adviserPackData, adviserPackFile } from "@/server/services/adviser-pack";
import { complianceDashboard } from "@/server/services/compliance-dashboard";
import { buildReport } from "@/server/report-registry";
import { grantPolicyCapability, recordFounderDecision, recordPolicyReview } from "@/server/services/policy-register";
import { configuredValuesFor } from "@/server/services/policy-values";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-plan.md; the founder's choices of 2026-12-03): the compliance dashboard, four compliance reports, and the Legal Adviser Pack (a PDF and an Excel workbook). Only the founder and the company administrator
 * may generate the pack, and every download is audited. THE PACK HOLDS NO EMPLOYEE DATA: the company below has employees, sickness spells with certificates, and payroll findings, and none of it may appear. Everything here is invented.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const founder = t.ctx("SUPER_ADMIN", null, 1);
  const admin = t.ctx("COMPANY_ADMIN", null, 2);
  const payroll = t.ctx("PAYROLL_ADMIN", null, 3);
  const finance = t.ctx("FINANCE", null, 4);
  const hr = t.ctx("HR_ADMIN", null, 5);
  const auditor = t.ctx("AUDITOR", null, 6);
  const employee = t.ctx("EMPLOYEE", null, 7);
  const supervisor = t.ctx("SUPERVISOR", null, 8);
  const person = async (role: Ctx["role"], name: string) => {
    const u = await db.user.create({ data: { organizationId: t.org.id, email: `${uid()}@pack.test`, name, passwordHash: "x", role } });
    return { user: u, ctx: { userId: u.id, orgId: t.org.id, role, name, email: u.email, employeeId: null } as Ctx };
  };
  const reviewer = await person("AUDITOR", "Entered Advice");
  await grantPolicyCapability(founder, reviewer.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's advice" });
  await db.payrollRule.create({ data: { organizationId: t.org.id, version: "2026.1", effectiveFrom: day("2026-01-01") } });
  await db.leavePolicy.create({ data: { organizationId: t.org.id } });
  const review = (outcome: "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" | "CONFLICT", approvedValues?: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    outcome,
    reviewerName: "A. Adviser",
    reviewerFirm: "Example Advisers LLP",
    reviewerCapacity: "Employment law adviser",
    submittedOn: "2026-11-30",
    reviewedOn: "2026-12-01",
    approvedWording: outcome === "CONFLICT" ? "" : "The approved wording.",
    requiredAmendments: outcome === "APPROVED_AS_BUILT" ? "" : "Amend as advised.",
    evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-PACK-1" }],
    approvedValues,
    ...over,
  });
  const approve = async (ref: PolicyRef, outcome: "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" = "APPROVED_AS_BUILT", over: Record<string, unknown> = {}) => {
    const values = await configuredValuesFor(ref, t.org.id);
    return recordPolicyReview(reviewer.ctx, ref, review(outcome, Object.keys(values).length ? (values as ApprovedValues) : undefined, over));
  };
  return { t, founder, admin, payroll, finance, hr, auditor, employee, supervisor, person, reviewer, review, approve };
}

/** Real personal data in the same company: employees, a sickness spell with its certificate, payroll findings, an activation request with a typed reason. None of it may reach the pack. */
async function personalData(w: Awaited<ReturnType<typeof world>>) {
  const e = await db.employee.create({ data: { organizationId: w.t.org.id, employeeNumber: "ZZ-NUM-90210", firstName: "Zebedee", lastName: "Pelumi-Unmistakable", employmentDate: day("2020-01-01"), categoryId: w.t.guardId } });
  const medType = await db.employeeDocumentType.create({ data: { organizationId: w.t.org.id, category: "MEDICAL", code: "SICK_NOTE", name: "Sickness certificate", sensitive: true, standard: false } });
  const cert = await db.employeeDocument.create({ data: { organizationId: w.t.org.id, employeeId: e.id, documentType: "MEDICAL_CERTIFICATE", fileReference: "CERT-FILE-REF-77", uploadedBy: "t", typeId: medType.id } });
  const spell = await db.sickSpell.create({ data: { organizationId: w.t.org.id, employeeId: e.id, cycleStart: day("2043-01-01"), cycleEnd: day("2043-12-31"), startDate: day("2043-06-01"), endDate: day("2043-06-02"), workingDays: 2, certificateDocumentId: cert.id, status: "APPROVED", recordedBy: "Rec", recordedByUserId: "rec", decisionNote: "SECRET-SICK-NOTE" } });
  const period = await db.payrollPeriod.create({ data: { organizationId: w.t.org.id, name: "Jan 2027", year: 2027, month: 1, startDate: day("2027-01-01"), endDate: day("2027-01-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: w.t.org.id, periodId: period.id, runNumber: 1, type: "REGULAR", status: "CALCULATED", description: "Test" } });
  await db.payrollValidationIssue.create({ data: { organizationId: w.t.org.id, runId: run.id, employeeId: e.id, category: "COMPLIANCE", severity: "CRITICAL", code: "POLICY_NOT_APPROVED", message: "FINDING-MESSAGE-TEXT about Zebedee", policyRef: "P2", followUp: "IN_PROGRESS", assignedTo: "Ada Payroll", followUpNote: "SECRET-FINDING-NOTE" } });
  await db.payrollValidationIssue.create({ data: { organizationId: w.t.org.id, runId: run.id, category: "COMPLIANCE", severity: "CRITICAL", code: "POLICY_NOT_APPROVED", message: "Another", policyRef: "P2", followUp: "OPEN" } });
  await db.policyActivation.create({ data: { organizationId: w.t.org.id, kind: "HOURLY_PAY_ON", status: "REFUSED", reason: "SECRET-ACTIVATION-REASON typed by a person", requestedBy: "Ada Payroll", requestedByUserId: "u-ada", gateAtRequest: [], decisionReason: "SECRET-DECISION-REASON", decidedAt: new Date() } });
  return { e, cert, spell };
}

const PERSONAL = ["Zebedee", "Pelumi-Unmistakable", "ZZ-NUM-90210", "CERT-FILE-REF-77", "SECRET-SICK-NOTE", "FINDING-MESSAGE-TEXT", "SECRET-FINDING-NOTE", "SECRET-ACTIVATION-REASON", "SECRET-DECISION-REASON", "2043-06-01"];

describe("the pack holds the policy facts, and no employee data", () => {
  it("has the seven policies, each review with its reviewer, firm, dates, wording, evidence reference and approved values, a conflict with the founder's decision, the activation log and the open findings by policy", async () => {
    const w = await world();
    await personalData(w);
    await w.approve("P1");
    await w.approve("P2", "APPROVED_WITH_AMENDMENTS", { approvedValues: { hourlyLeavePct: 3, hourlyLeaveBasis: "BASIC" } });
    await recordPolicyReview(w.reviewer.ctx, "P3", w.review("CONFLICT"));
    const conflict = await db.policyReview.findFirstOrThrow({ where: { organizationId: w.t.org.id, outcome: "CONFLICT" } });
    await recordFounderDecision(w.founder, conflict.id, { kind: "AMEND_POLICY", decision: "Amend the averaging months", supportingReference: "Minute 7" });
    const pack = await adviserPackData(w.founder);
    expect(pack.policies.map((p) => p.ref)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    expect(pack.company.name).toBe(w.t.org.name);
    expect(pack.generatedBy).toBe(w.founder.name);
    expect(pack.generatedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const p2 = pack.policies.find((p) => p.ref === "P2")!;
    expect(p2.statusLabel).toBe("Approved with amendments");
    expect(p2.reviews[0]).toMatchObject({ reviewerName: "A. Adviser", reviewerFirm: "Example Advisers LLP", reviewedOn: "2026-12-01", approvedWording: "The approved wording." });
    expect(p2.reviews[0].evidence[0].reference).toBe("Letter of 1 December 2026, ref EX-PACK-1");
    expect(p2.differences).toEqual([{ label: "Leave pay percentage", where: "payroll rule 2026.1", approved: "3%", actual: "2.5%" }]);
    expect(pack.policies.find((p) => p.ref === "P3")!.reviews[0].founderDecision).toMatchObject({ kind: "Amend the policy", supportingReference: "Minute 7" });
    expect(pack.policies.find((p) => p.ref === "P4")!.statusLabel).toBe("Outstanding");
    expect(pack.policies.find((p) => p.ref === "P7")!.questions.join(" ")).toMatch(/how long/i);
    expect(pack.activations).toHaveLength(1);
    expect(pack.activations[0]).toMatchObject({ kind: "Switch hourly pay on", status: "Refused: a review does not approve it", requestedBy: "Ada Payroll" });
    expect(pack.findings).toEqual([{ policyRef: "P2", open: 2, byFollowUp: { IN_PROGRESS: 1, OPEN: 1 } }]);
    expect(pack.statement).toMatch(/not a legal opinion/i);
  });

  it("contains NOTHING about an employee, a sickness spell, a certificate, a finding's words or a typed reason, in any form", async () => {
    const w = await world();
    const p = await personalData(w);
    await w.approve("P7");
    const pack = await adviserPackData(w.founder);
    const json = JSON.stringify(pack);
    for (const s of [...PERSONAL, p.e.id, p.cert.id, p.spell.id]) expect(json).not.toContain(s);
    // and in the files themselves
    const pdf = await adviserPackFile(w.founder, "pdf");
    const xlsx = await adviserPackFile(w.founder, "xlsx");
    const raw = Buffer.from(pdf.bytes).toString("latin1");
    for (const s of PERSONAL) expect(raw).not.toContain(s);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(xlsx.bytes) as never);
    const cells: string[] = [];
    wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => cells.push(String(c.value ?? "")))));
    for (const s of [...PERSONAL, p.e.id]) expect(cells.join("\n")).not.toContain(s);
  });

  it("never includes another company's register or reviews", async () => {
    const a = await world();
    const b = await world();
    await a.approve("P1");
    await b.approve("P1", "APPROVED_AS_BUILT", { reviewerName: "Other Company Adviser" });
    const pack = await adviserPackData(a.founder);
    expect(JSON.stringify(pack)).not.toContain("Other Company Adviser");
    expect(pack.policies.find((x) => x.ref === "P1")!.reviews).toHaveLength(1);
  });

  it("shows a bureau client the bureau's register, and says so", async () => {
    const bureau = await world();
    const client = await world();
    await db.organization.update({ where: { id: bureau.t.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: client.t.org.id }, data: { bureauOrganizationId: bureau.t.org.id } });
    await bureau.approve("P1", "APPROVED_AS_BUILT", { reviewerName: "Bureau Adviser" });
    const pack = await adviserPackData(client.founder);
    expect(pack.registerKept).toMatch(/bureau/i);
    expect(pack.policies.find((x) => x.ref === "P1")!.reviews[0].reviewerName).toBe("Bureau Adviser");
    expect((await adviserPackData(bureau.founder)).registerKept).toMatch(/company itself/i);
  });
});

describe("who may generate the pack", () => {
  it("is the founder and the company administrator only: HR, payroll, finance, the auditor, a supervisor and an employee are refused, for the data and for both files", async () => {
    const w = await world();
    for (const c of [w.founder, w.admin]) await expect(adviserPackData(c)).resolves.toBeTruthy();
    for (const c of [w.hr, w.payroll, w.finance, w.auditor, w.supervisor, w.employee]) {
      await expect(adviserPackData(c)).rejects.toThrow(/permission/);
      await expect(adviserPackFile(c, "pdf")).rejects.toThrow(/permission/);
      await expect(adviserPackFile(c, "xlsx")).rejects.toThrow(/permission/);
    }
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "ADVISER_PACK_DOWNLOADED" } })).toBe(0);
  });
});

describe("the files", () => {
  it("is a real PDF of several pages and a real workbook, with a file name that says what it is and when", async () => {
    const w = await world();
    await w.approve("P1");
    const pdf = await adviserPackFile(w.admin, "pdf");
    expect(pdf.contentType).toBe("application/pdf");
    expect(pdf.fileName).toMatch(/^legal-adviser-pack-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect((await PDFDocument.load(pdf.bytes)).getPageCount()).toBeGreaterThanOrEqual(3);
    const xlsx = await adviserPackFile(w.admin, "xlsx");
    expect(xlsx.contentType).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(xlsx.fileName).toMatch(/^legal-adviser-pack-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(xlsx.bytes) as never);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Read me", "Policies", "Settings", "Reviews", "Evidence", "Questions", "Activations", "Findings"]);
    expect(wb.getWorksheet("Policies")!.rowCount).toBe(8);
  });

  it("audits every download with who, the format and counts, never the content, and a second download is a second entry", async () => {
    const w = await world();
    await w.approve("P1");
    await adviserPackFile(w.founder, "pdf");
    await adviserPackFile(w.founder, "pdf");
    await adviserPackFile(w.admin, "xlsx");
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ADVISER_PACK_DOWNLOADED" }, orderBy: { createdAt: "asc" } });
    expect(log).toHaveLength(3);
    expect(log.map((l) => (l.newValue as { format: string }).format)).toEqual(["pdf", "pdf", "xlsx"]);
    expect(log[0].newValue).toMatchObject({ policies: 7, reviews: 1 });
    expect(log[2].userId).toBe(w.admin.userId);
    const text = JSON.stringify(log);
    for (const s of ["A. Adviser", "EX-PACK-1", "Example Advisers"]) expect(text).not.toContain(s);
  });

  it("refuses a format that is not one of the two", async () => {
    const w = await world();
    await expect(adviserPackFile(w.founder, "docx" as never)).rejects.toThrow(/format/i);
  });
});

describe("the dashboard", () => {
  it("counts the policies by status, the settings that differ, the open requests and findings, and filters them", async () => {
    const w = await world();
    await personalData(w);
    await w.approve("P1");
    await w.approve("P2", "APPROVED_WITH_AMENDMENTS", { approvedValues: { hourlyLeavePct: 3, hourlyLeaveBasis: "BASIC" } });
    await recordPolicyReview(w.reviewer.ctx, "P3", w.review("CONFLICT"));
    await db.policyActivation.create({ data: { organizationId: w.t.org.id, kind: "HOLIDAY_RECOVERY_ON", status: "REQUESTED", reason: "x", requestedBy: "Ada", requestedByUserId: "u", gateAtRequest: [] } });
    const d = await complianceDashboard(w.auditor, {});
    expect(d.summary.total).toBe(7);
    expect(d.summary.byStatus).toEqual({ OUTSTANDING: 4, APPROVED_AS_BUILT: 1, APPROVED_WITH_AMENDMENTS: 1, CONFLICT: 1 });
    expect(d.summary.differing).toBe(1);
    expect(d.summary.openFindings).toBe(2);
    expect(d.openRequests).toBe(1);
    expect(d.categories).toEqual(expect.arrayContaining(["Leave", "Pay", "Privacy"]));
    expect(d.canGeneratePack).toBe(false);
    const conflict = await complianceDashboard(w.founder, { status: "CONFLICT" });
    expect(conflict.policies.map((p) => p.ref)).toEqual(["P3"]);
    expect(conflict.summary.total).toBe(1);
    expect(conflict.canGeneratePack).toBe(true);
    expect((await complianceDashboard(w.admin, { category: "Leave" })).policies.map((p) => p.ref)).toEqual(["P1", "P4"]);
    expect((await complianceDashboard(w.admin, { from: "2026-12-01", to: "2026-12-01" })).policies.map((p) => p.ref)).toEqual(["P1", "P2", "P3"]);
  });

  it("is for people who may see the register, and never shows an employee's data", async () => {
    const w = await world();
    await personalData(w);
    for (const c of [w.auditor, w.hr, w.payroll, w.finance, w.admin, w.founder]) await expect(complianceDashboard(c, {})).resolves.toBeTruthy();
    await expect(complianceDashboard(w.employee, {})).rejects.toThrow(/permission/);
    const json = JSON.stringify(await complianceDashboard(w.founder, {}));
    for (const s of PERSONAL) expect(json).not.toContain(s);
  });
});

describe("the four compliance reports", () => {
  it("the register lists the seven policies with status, latest review, reviewer and how the settings compare", async () => {
    const w = await world();
    await w.approve("P1");
    const r = (await buildReport(w.auditor, "policy-register" as never, {}))!;
    expect(r.rows).toHaveLength(7);
    expect(r.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["ref", "policy", "category", "status", "reviewedOn", "reviewer", "settings"]));
    expect(r.rows.find((x) => x.ref === "P1")).toMatchObject({ status: "Approved as built", reviewedOn: "2026-12-01", reviewer: "A. Adviser" });
    expect(r.rows.find((x) => x.ref === "P2")).toMatchObject({ status: "Outstanding" });
  });

  it("the review history lists every review newest first and respects a date range", async () => {
    const w = await world();
    await w.approve("P1");
    await w.approve("P1", "APPROVED_AS_BUILT", { reviewedOn: "2026-12-02" });
    await w.approve("P4", "APPROVED_AS_BUILT", { reviewedOn: "2026-10-15", submittedOn: "2026-10-01" });
    const all = (await buildReport(w.auditor, "policy-reviews" as never, {}))!;
    expect(all.rows).toHaveLength(3);
    const ranged = (await buildReport(w.auditor, "policy-reviews" as never, { from: "2026-11-01", to: "2026-12-31" }))!;
    expect(ranged.rows.map((x) => x.ref)).toEqual(["P1", "P1"]);
    expect(all.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["ref", "outcome", "reviewedOn", "reviewer", "firm", "evidence"]));
  });

  it("the activation log lists every request including the refused ones, with no typed reason, and the findings report counts by policy and follow-up", async () => {
    const w = await world();
    await personalData(w);
    const act = (await buildReport(w.auditor, "policy-activations" as never, {}))!;
    expect(act.rows).toHaveLength(1);
    expect(act.rows[0]).toMatchObject({ switch: "Switch hourly pay on", result: "Refused: a review does not approve it", requestedBy: "Ada Payroll" });
    const f = (await buildReport(w.auditor, "policy-findings" as never, {}))!;
    expect(f.rows).toHaveLength(2);
    expect(f.rows.every((x) => x.policy === "P2")).toBe(true);
    const json = JSON.stringify([act, f]);
    for (const s of PERSONAL) expect(json).not.toContain(s);
  });
});
