import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { designateOwner } from "@/server/services/tenant-owner";
import { createUser } from "@/server/services/users";
import { controlsReport } from "@/server/services/payroll-controls-report";
import { isolatedOrg, uid } from "../helpers";

/**
 * The owner's payroll controls report (the last piece of payroll governance step 3). Read-only: it gathers what the earlier steps record and says what needs the owner's attention.
 * Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const NOW = new Date("2026-12-11T10:00:00Z");

async function person(orgId: string, role: Ctx["role"], label: string, extra: { active?: boolean } = {}) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@report.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", ...extra } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

async function world() {
  const t = await isolatedOrg();
  const owner = await person(t.org.id, "COMPANY_ADMIN", "owner");
  const auditor = await person(t.org.id, "AUDITOR", "auditor");
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  let n = 0;
  const run = (status: string, extra: Record<string, unknown> = {}) =>
    db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: ++n, status: status as never, employeeCount: 0, taxRuleVersion: "test", ...extra } });
  return { t, owner, auditor, period, run };
}

describe("who may read the report", () => {
  it("the Company Administrator and the Auditor may; the people who run, review, approve or pay payroll, HR and the platform administrator may not", async () => {
    const w = await world();
    await controlsReport(w.owner, 90, NOW);
    await controlsReport(w.auditor, 90, NOW);
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "HR_ADMIN", "OPERATIONS", "SUPER_ADMIN"] as const) {
      await expect(controlsReport(w.t.ctx(role, null, 9), 90, NOW), role).rejects.toThrow();
    }
  }, 120_000);

  it("never shows another company's records", async () => {
    const a = await world();
    const b = await world();
    await designateOwner(a.owner, a.owner.userId, true);
    const run = await a.run("LOCKED");
    const marker = `Marker-${uid()}${uid()} matches no employee`;
    await db.reconciliationFinding.create({ data: { organizationId: a.t.org.id, runId: run.id, category: "SUSPECTED_FRAUD", description: marker, status: "OPEN", raisedBy: "x", raisedByUserId: "u1" } });
    expect((await controlsReport(a.owner, 90, NOW)).findings.open).toBe(1);
    const mine = await controlsReport(b.owner, 90, NOW);
    expect(mine.owner.status).toBe("NONE");
    expect(mine.findings.open).toBe(0);
    expect(mine.posted.unsettled).toBe(0);
    expect(JSON.stringify(mine)).not.toContain(marker);
  }, 120_000);
});

describe("the owner and who can run payroll", () => {
  it("names the owner and the people who can run payroll, and says what the number means", async () => {
    const w = await world();
    await designateOwner(w.owner, w.owner.userId, true);
    await person(w.t.org.id, "PAYROLL_ADMIN", "preparer");
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.owner.status).toBe("OK");
    expect(r.owner.current?.name).toBe(w.owner.name);
    expect(r.staff.count).toBe(2);
    expect(r.staff.smallCompany).toBe(true);
    expect(r.staff.people.map((p) => p.name).sort()).toEqual([w.owner.name, "preparer PAYROLL_ADMIN"].sort());
    expect(r.attention.map((a) => a.text).join(" ")).toMatch(/two people can run payroll/i);
  }, 120_000);

  it("says so when there is no owner, and when the owner has lost access", async () => {
    const w = await world();
    expect((await controlsReport(w.owner, 90, NOW)).attention.some((a) => a.level === "AMBER" && /no tenant owner/i.test(a.text))).toBe(true);
    const second = await person(w.t.org.id, "COMPANY_ADMIN", "second");
    await designateOwner(w.owner, second.userId, true);
    await db.user.update({ where: { id: second.userId }, data: { active: false } });
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.owner.status).toBe("NEEDS_REASSIGNING");
    expect(r.attention[0]).toMatchObject({ level: "RED", text: expect.stringMatching(/exceptions are blocked/i) });
  }, 120_000);

  it("lists the changes to who can run payroll inside the period, with who did it and why, and leaves out older ones", async () => {
    const w = await world();
    await createUser(w.owner, { name: "A finance person", email: `fin.${uid()}@report.test`, role: "FINANCE", password: "Password123!" });
    // an old change, outside the 30-day window but inside the 365-day one
    await db.auditLog.create({
      data: { organizationId: w.t.org.id, userId: w.owner.userId, userName: w.owner.name, action: "PAYROLL_SMALL_COMPANY_CHANGED", entity: "Organization", entityId: w.t.org.id,
        oldValue: { count: 1, eligible: true }, newValue: { before: { count: 1, eligible: true }, after: { count: 2, eligible: true }, cause: "user created" }, createdAt: new Date("2026-02-01T09:00:00Z") },
    });
    const recent = await controlsReport(w.owner, 30, new Date());
    expect(recent.staffChanges).toHaveLength(1);
    expect(recent.staffChanges[0]).toMatchObject({ by: w.owner.name, cause: "user created", before: { count: 1 }, after: { count: 2 } });
    const wide = await controlsReport(w.owner, 365, new Date("2026-12-11T10:00:00Z"));
    expect(wide.staffChanges.length).toBe(2);
  }, 120_000);
});

describe("sole-operator approvals", () => {
  it("counts the independent reviews that are overdue, waiting or completed with concerns, and flags them", async () => {
    const w = await world();
    const mk = async (status: string, review: Record<string, unknown>, usedAt = "2026-12-01T09:00:00Z") => {
      const run = await w.run("LOCKED");
      return db.approvalException.create({
        data: { organizationId: w.t.org.id, runId: run.id, requestedByUserId: w.owner.userId, requestedBy: w.owner.name, requestedAt: new Date(usedAt), reason: "Only person who runs payroll.", acknowledgement: "I understand.",
          controlUserCount: 1, calculationCount: 1, status, usedAt: new Date(usedAt), ...review },
      });
    };
    await mk("USED", { reviewStatus: "OUTSTANDING", reviewDueOn: "2026-12-04" }); // overdue at 11 December
    await mk("USED", { reviewStatus: "OUTSTANDING", reviewDueOn: "2026-12-18" }); // waiting
    await mk("USED", { reviewStatus: "COMPLETED", reviewDueOn: "2026-12-05", reviewedAt: new Date("2026-12-05T09:00:00Z"), reviewedBy: "Auditor", reviewedByUserId: "a1", reviewOutcome: "CONCERNS", reviewNotes: "Two lines unexplained." });
    await mk("USED", { reviewStatus: "COMPLETED", reviewDueOn: "2026-12-05", reviewedAt: new Date("2026-12-05T09:00:00Z"), reviewedBy: "Auditor", reviewedByUserId: "a1", reviewOutcome: "CONFIRMED", reviewNotes: "Fine." });
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.exceptions).toMatchObject({ outstanding: 2, overdue: 1, withConcerns: 1 });
    expect(r.exceptions.items).toHaveLength(4);
    const text = r.attention.map((a) => `${a.level}: ${a.text}`).join("\n");
    expect(text).toMatch(/RED: 1 independent review of a sole-operator approval is overdue/i);
    expect(text).toMatch(/AMBER: 1 independent review.*waiting, not yet due/i);
    expect(text).toMatch(/RED: 1 independent review of a sole-operator approval recorded concerns/i);
  }, 120_000);
});

describe("waivers, critical findings and payrolls that are not settled", () => {
  it("counts open waiver follow-ups (overdue or not) and critical findings, open or resolved", async () => {
    const w = await world();
    const waiver = async (dueOn: string) => {
      const run = await w.run("PAID");
      return db.reconciliationWaiver.create({
        data: { organizationId: w.t.org.id, runId: run.id, status: "APPROVED", live: true, requestedBy: "Finance", requestedByUserId: "u1", requestedAt: new Date("2026-12-01T09:00:00Z"), reason: "Bank file one kobo out.",
          payslipTotal: "200000.00", bankTotal: "200000.01", differenceTotal: "0.01", materialityThreshold: "10000.00", unexplained: "0.00", missingFigures: [], decidedBy: "Admin", decidedByUserId: "u2", decidedAt: new Date("2026-12-02T09:00:00Z"),
          followUpDueOn: dueOn, followUpStatus: "OPEN" },
      });
    };
    await waiver("2026-12-05"); // overdue
    await waiver("2026-12-20");
    const run = await w.run("LOCKED");
    await db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: run.id, category: "DUPLICATE_PAYMENT", description: "One person paid twice.", status: "OPEN", raisedBy: "Finance", raisedByUserId: "u1", raisedAt: new Date("2026-12-03T09:00:00Z") } });
    await db.reconciliationFinding.create({
      data: { organizationId: w.t.org.id, runId: run.id, category: "SUSPECTED_FRAUD", description: "A name matches no employee.", status: "RESOLVED", raisedBy: "Finance", raisedByUserId: "u1", raisedAt: new Date("2026-12-03T09:00:00Z"),
        resolvedBy: "Admin", resolvedByUserId: "u2", resolvedAt: new Date("2026-12-04T09:00:00Z"), resolution: "Checked: a new starter." },
    });
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.waivers).toMatchObject({ followUpsOpen: 2, followUpsOverdue: 1 });
    expect(r.findings).toMatchObject({ open: 1, raisedInWindow: 2, resolvedInWindow: 1 });
    const text = r.attention.map((a) => `${a.level}: ${a.text}`).join("\n");
    expect(text).toMatch(/RED: 1 waiver follow-up is overdue/i);
    expect(text).toMatch(/RED: 1 critical finding is open/i);
  }, 120_000);

  it("lists posted payrolls that are neither reconciled nor waived, and counts the reconciled and archived ones", async () => {
    const w = await world();
    const open = await w.run("LOCKED");
    const paid = await w.run("PAID");
    const waivedRun = await w.run("PAID");
    await db.reconciliationWaiver.create({
      data: { organizationId: w.t.org.id, runId: waivedRun.id, status: "APPROVED", live: true, requestedBy: "F", requestedByUserId: "u1", requestedAt: new Date("2026-12-01T09:00:00Z"), reason: "One kobo.", payslipTotal: "1.00", differenceTotal: "0.01",
        materialityThreshold: "10000.00", unexplained: "0.00", missingFigures: [], decidedBy: "A", decidedByUserId: "u2", decidedAt: new Date("2026-12-02T09:00:00Z"), followUpDueOn: "2026-12-20", followUpStatus: "OPEN" },
    });
    await w.run("RECONCILED", { tieOutAt: new Date(), tieOutBy: "F", tieOutByUserId: "u1" });
    await w.run("CALCULATED"); // not posted: not counted
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.posted.unsettled).toBe(2);
    expect(r.posted.items.map((i) => i.runId).sort()).toEqual([open.id, paid.id].sort());
    expect(r.posted.reconciled).toBe(1);
    expect(r.posted.waived).toBe(1);
    expect(r.attention.some((a) => /2 posted payrolls are neither reconciled nor waived/i.test(a.text))).toBe(true);
  }, 120_000);
});

describe("the two-person route (founder decision D3)", () => {
  const EXAMINED = "Examined the payroll register, the variance explanations and the net pay list against last month; all agreed.";
  /** What approveRun writes when the preparer reviewed their own payroll and someone else approved after examining the evidence (pinned in payroll-separation.test.ts). */
  const approval = (w: Awaited<ReturnType<typeof world>>, runId: string, by: string, newValue: Record<string, string | boolean>, at: Date, orgId = w.t.org.id) =>
    db.auditLog.create({ data: { organizationId: orgId, userId: w.owner.userId, userName: by, action: "PAYROLL_APPROVAL", entity: "PayrollRun", entityId: runId, newValue, createdAt: at } });

  it("lists each payroll approved on the two-person route with who prepared, who approved and what they examined, and says it is not independent review", async () => {
    const w = await world();
    const run = await w.run("APPROVED", { calculatedBy: "Rita Preparer", reviewedBy: "Rita Preparer", selfReviewed: true, approvedBy: "Ade Approver", approvedAt: new Date("2026-12-05T09:00:00Z") });
    await approval(w, run.id, "Ade Approver", { period: "2026-07", reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED }, new Date("2026-12-05T09:00:00Z"));
    const r = await controlsReport(w.owner, 30, NOW);
    expect(r.twoPerson.count).toBe(1);
    expect(r.twoPerson.items).toHaveLength(1);
    expect(r.twoPerson.items[0]).toMatchObject({ runId: run.id, label: "2026-07 run 1", preparedBy: "Rita Preparer", approvedBy: "Ade Approver", examination: EXAMINED });
    expect(r.twoPerson.items[0].approvedAt).toEqual(new Date("2026-12-05T09:00:00Z"));
    const line = r.attention.find((a) => /two-person route/i.test(a.text));
    expect(line).toMatchObject({ level: "INFO", text: expect.stringMatching(/1 payroll was approved on the two-person route.*compensating control.*not independent review/i) });
  }, 120_000);

  it("leaves out independent approvals, sole-operator approvals, approvals outside the period, and another company's", async () => {
    const w = await world();
    const other = await world();
    const independent = await w.run("APPROVED", { approvedBy: "Ade Approver" });
    await approval(w, independent.id, "Ade Approver", { reviewKind: "INDEPENDENT" }, new Date("2026-12-04T09:00:00Z"));
    const sole = await w.run("APPROVED", { approvedBy: "Owner", selfApprovedException: true });
    await approval(w, sole.id, "Owner", { reviewKind: "SOLE_OPERATOR_EXCEPTION" }, new Date("2026-12-04T10:00:00Z"));
    const old = await w.run("APPROVED", { selfReviewed: true, approvedBy: "Ade Approver" });
    await approval(w, old.id, "Ade Approver", { reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED }, new Date("2026-02-01T09:00:00Z"));
    const theirs = await other.run("APPROVED", { selfReviewed: true, approvedBy: "Zed Other" });
    await approval(other, theirs.id, "Zed Other", { reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: "Marker-" + uid() + " other company note, long enough to count" }, new Date("2026-12-05T09:00:00Z"));
    const r = await controlsReport(w.owner, 30, NOW);
    expect(r.twoPerson.count).toBe(0);
    expect(r.twoPerson.items).toEqual([]);
    expect(r.attention.some((a) => /two-person route/i.test(a.text))).toBe(false);
    expect(JSON.stringify(r)).not.toContain("Zed Other");
    // the longer period brings the old one in
    const wide = await controlsReport(w.owner, 365, new Date("2026-12-11T10:00:00Z"));
    expect(wide.twoPerson.count).toBe(1);
    expect(wide.twoPerson.items[0].approvedBy).toBe("Ade Approver");
  }, 120_000);

  it("keeps the count complete when the list is cut, newest first", async () => {
    const w = await world();
    for (let i = 1; i <= 3; i++) {
      const run = await w.run("APPROVED", { calculatedBy: "Rita Preparer", selfReviewed: true, approvedBy: "Ade Approver" });
      await approval(w, run.id, "Ade Approver", { reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED }, new Date("2026-12-0" + i + "T09:00:00Z"));
    }
    const r = await controlsReport(w.owner, 30, NOW, { rows: 2 });
    expect(r.twoPerson.count).toBe(3);
    expect(r.twoPerson.items).toHaveLength(2);
    expect(r.twoPerson.items.map((i) => i.label)).toEqual(["2026-07 run 3", "2026-07 run 2"]);
    expect(r.attention.find((a) => /two-person route/i.test(a.text))?.text).toMatch(/3 payrolls were approved on the two-person route/i);
  }, 120_000);
});

describe("a company in good order", () => {
  it("has nothing that needs attention", async () => {
    const w = await world();
    await designateOwner(w.owner, w.owner.userId, true);
    await db.organization.update({ where: { id: w.t.org.id }, data: { payrollReviewRequired: true } });
    for (const role of ["PAYROLL_ADMIN", "FINANCE"] as const) await person(w.t.org.id, role, role.toLowerCase());
    const r = await controlsReport(w.owner, 90, NOW);
    expect(r.staff.count).toBe(3);
    expect(r.attention).toEqual([]);
  }, 120_000);
});
