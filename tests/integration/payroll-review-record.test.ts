import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { approveRun, reviewRun, submitForApproval, withdrawReview } from "@/server/services/payroll";
import { reviewRecords } from "@/server/services/payroll-review-record";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll controls phase 2, piece P4 (docs/plans/payroll-controls-phase2-plan.md, requirement 4c): a documented review. Every review writes a record (who, when, outcome, comments, the
 * findings still open at that moment); the record cannot be changed or removed; where payroll controls are on, a payroll cannot be approved without the record of its current review.
 * Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function person(orgId: string, role: Ctx["role"], label: string) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@rev.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

/** A company with the given people and a July payroll the first of them calculated. Payroll controls are on unless asked otherwise. */
async function world(roles: Ctx["role"][], opts: { reviewRequired?: boolean } = {}) {
  const t = await isolatedOrg();
  await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: opts.reviewRequired ?? true } });
  const people: Ctx[] = [];
  for (const [i, role] of roles.entries()) people.push(await person(t.org.id, role, `p${i + 1}`));
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, calculatedBy: people[0].name, preparedByUserIds: [people[0].userId], calculationCount: 1, taxRuleVersion: "test" },
  });
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const records = () => db.payrollReviewRecord.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
  const issue = (over: Record<string, unknown> = {}) =>
    db.payrollValidationIssue.create({ data: { organizationId: t.org.id, runId: run.id, category: "SALARY", severity: "WARNING", code: "SAL_JUMP", message: "Ada Invented earns far more than last month", ...over } as never });
  return { t, people, period, run, row, records, issue };
}

describe("every review leaves a record", () => {
  it("writes who reviewed, when, the outcome and the comments, in the same step as the review", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const [, reviewer] = w.people;
    await reviewRun(reviewer, w.run.id, { comments: "  Checked the register against last month.  " });
    const [rec] = await w.records();
    expect(rec).toMatchObject({ organizationId: w.t.org.id, runId: w.run.id, outcome: "PASSED", reviewerUserId: reviewer.userId, reviewer: reviewer.name, selfReview: false, comments: "Checked the register against last month." });
    expect((await w.row()).reviewedAt?.getTime()).toBeLessThanOrEqual(rec.createdAt.getTime() + 5_000);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PAYROLL_REVIEWED", entityId: w.run.id } });
    expect(audit.newValue).toMatchObject({ recordId: rec.id });
  }, 120_000);

  it("takes no comments as an empty note, and refuses a note that is too long without reviewing anything", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const [, reviewer] = w.people;
    await expect(reviewRun(reviewer, w.run.id, { comments: "x".repeat(2001) })).rejects.toThrow(/2000/);
    expect((await w.row()).status).toBe("CALCULATED");
    expect(await w.records()).toHaveLength(0);
    await reviewRun(reviewer, w.run.id);
    expect((await w.records())[0].comments).toBe("");
  }, 120_000);

  it("records the findings still open at that moment as ids and codes only, never the message or the employee", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const open = await w.issue({});
    await w.issue({ resolved: true });
    await w.issue({ severity: "CRITICAL", overridden: true, overrideReason: "Checked and fine" });
    await reviewRun(w.people[1], w.run.id, { comments: "Salary jump is the agreed promotion; HR to confirm the letter." });
    const [rec] = await w.records();
    expect(rec.findings).toEqual([{ issueId: open.id, category: "SALARY", severity: "WARNING", code: "SAL_JUMP" }]);
    expect(JSON.stringify(rec.findings)).not.toMatch(/Ada Invented/);
  }, 120_000);

  it("says the preparer reviewed their own payroll when they did (small company), never calling it independent", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await reviewRun(w.people[0], w.run.id);
    const [rec] = await w.records();
    expect(rec).toMatchObject({ outcome: "PASSED", reviewerUserId: w.people[0].userId, selfReview: true });
  }, 120_000);

  it("writes a RETURNED record with the reason when a review is withdrawn, and keeps the earlier PASSED record: history is added to, never rewritten", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const [, reviewer] = w.people;
    await reviewRun(reviewer, w.run.id);
    await expect(withdrawReview(reviewer, w.run.id, "   ")).rejects.toThrow();
    await withdrawReview(reviewer, w.run.id, "Two allowances look doubled.");
    expect((await w.row()).status).toBe("CALCULATED");
    await reviewRun(reviewer, w.run.id, { comments: "Corrected and rechecked." });
    const recs = await w.records();
    expect(recs.map((r) => r.outcome)).toEqual(["PASSED", "RETURNED", "PASSED"]);
    expect(recs[1]).toMatchObject({ comments: "Two allowances look doubled.", reviewerUserId: reviewer.userId });
    expect(recs[2].comments).toBe("Corrected and rechecked.");
  }, 120_000);
});

describe("a review with findings still open needs a note (founder decision, 2026-12-13)", () => {
  it("refuses the review without a note, leaves the payroll Calculated and writes nothing", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await w.issue({});
    await w.issue({ code: "SAL_DROP" });
    for (const note of [undefined, "", "   "]) await expect(reviewRun(w.people[1], w.run.id, note === undefined ? {} : { comments: note })).rejects.toThrow(/2 findings are still open.*why.*actions or risks/i);
    expect((await w.row()).status).toBe("CALCULATED");
    expect((await w.row()).reviewedByUserId).toBeNull();
    expect(await w.records()).toHaveLength(0);
    expect(await db.runStatusEvent.count({ where: { runId: w.run.id, toStatus: "REVIEWED" } })).toBe(0);
  }, 120_000);

  it("accepts the review with a note, records every open finding individually, and leaves every finding exactly as it was", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const a = await w.issue({});
    const b = await w.issue({ code: "SAL_DROP", severity: "CRITICAL" });
    const before = await db.payrollValidationIssue.findMany({ where: { runId: w.run.id }, orderBy: { id: "asc" } });
    await reviewRun(w.people[1], w.run.id, { comments: "Both stay open: payroll officer to confirm the two salaries by Friday; risk is a wrong net pay for two people." });
    const [rec] = await w.records();
    expect(rec.findings).toHaveLength(2);
    expect((rec.findings as Array<{ issueId: string }>).map((f) => f.issueId).sort()).toEqual([a.id, b.id].sort());
    // the note resolves, closes and overrides nothing: not a field of any finding changed
    const after = await db.payrollValidationIssue.findMany({ where: { runId: w.run.id }, orderBy: { id: "asc" } });
    expect(after).toEqual(before);
    expect(after.every((i) => !i.resolved && !i.overridden)).toBe(true);
    expect((await w.row()).status).toBe("REVIEWED");
  }, 120_000);

  it("needs no note when nothing is open: findings that are resolved or overridden do not count", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await w.issue({ resolved: true });
    await w.issue({ severity: "CRITICAL", overridden: true, overrideReason: "Checked and fine" });
    await reviewRun(w.people[1], w.run.id);
    expect((await w.records())[0]).toMatchObject({ outcome: "PASSED", comments: "", findings: [] });
  }, 120_000);

  it("applies to a preparer reviewing their own payroll in a small company too", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await w.issue({});
    await expect(reviewRun(w.people[0], w.run.id)).rejects.toThrow(/still open/i);
    await reviewRun(w.people[0], w.run.id, { comments: "Accepted for now; second person to examine the evidence at approval." });
    expect((await w.records())[0]).toMatchObject({ selfReview: true, outcome: "PASSED" });
  }, 120_000);

  it("does not ask for more when a review is withdrawn (that always needs a reason, as before)", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await w.issue({});
    await reviewRun(w.people[1], w.run.id, { comments: "Open on purpose, see note." });
    await withdrawReview(w.people[1], w.run.id, "Back to the preparer to fix the finding.");
    expect((await w.records()).map((r) => r.outcome)).toEqual(["PASSED", "RETURNED"]);
  }, 120_000);
});

describe("approval needs the record of the current review (where payroll controls are on)", () => {
  it("approves a payroll whose review has its record", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await reviewRun(w.people[1], w.run.id);
    await submitForApproval(w.people[0], w.run.id);
    await approveRun(w.people[2], w.run.id);
    expect((await w.row()).status).toBe("APPROVED");
  }, 120_000);

  it("refuses a payroll that was reviewed before records were kept (no record), and says how to put it right", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "PENDING_APPROVAL", reviewedBy: w.people[1].name, reviewedByUserId: w.people[1].userId, reviewedAt: new Date(), submittedBy: w.people[0].name, submittedByUserId: w.people[0].userId, submittedAt: new Date() } });
    await expect(approveRun(w.people[2], w.run.id)).rejects.toThrow(/review record/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
    await expect(approveRun(w.people[2], w.run.id)).rejects.toThrow(/withdraw.*review.*again|review.*again/i);
  }, 120_000);

  it("refuses when the latest record is not a pass by the person the payroll says reviewed it", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await reviewRun(w.people[1], w.run.id);
    await submitForApproval(w.people[0], w.run.id);
    // somebody else's record is the latest: the run's reviewer no longer matches it
    await db.payrollReviewRecord.create({ data: { organizationId: w.t.org.id, runId: w.run.id, outcome: "PASSED", reviewerUserId: w.people[2].userId, reviewer: w.people[2].name, selfReview: false, comments: "", findings: [] } });
    await expect(approveRun(w.people[2], w.run.id)).rejects.toThrow(/review record/i);
    await db.payrollReviewRecord.create({ data: { organizationId: w.t.org.id, runId: w.run.id, outcome: "RETURNED", reviewerUserId: w.people[1].userId, reviewer: w.people[1].name, selfReview: false, comments: "Back it goes", findings: [] } });
    await expect(approveRun(w.people[2], w.run.id)).rejects.toThrow(/review record/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
  }, 120_000);

  it("asks for no record where the company does not require review (nothing changes for them)", async () => {
    const w = await world(["PAYROLL_ADMIN", "COMPANY_ADMIN"], { reviewRequired: false });
    await submitForApproval(w.people[0], w.run.id);
    await approveRun(w.people[1], w.run.id);
    expect((await w.row()).status).toBe("APPROVED");
    expect(await w.records()).toHaveLength(0);
  }, 120_000);
});

describe("the record is evidence: it cannot be changed or removed, and the database holds its rules", () => {
  async function oneRecord() {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await reviewRun(w.people[1], w.run.id);
    const [rec] = await w.records();
    return { w, rec };
  }

  it("refuses an update and a delete, even from the database", async () => {
    const { rec } = await oneRecord();
    await expect(db.payrollReviewRecord.update({ where: { id: rec.id }, data: { comments: "Rewritten" } })).rejects.toThrow(/cannot be changed or removed/i);
    await expect(db.payrollReviewRecord.delete({ where: { id: rec.id } })).rejects.toThrow(/cannot be changed or removed/i);
    expect((await db.payrollReviewRecord.findUniqueOrThrow({ where: { id: rec.id } })).comments).toBe("");
  }, 120_000);

  it("refuses an outcome that is not passed or returned, a return with no reason, and a note over 2000 characters", async () => {
    const { w } = await oneRecord();
    const base = { organizationId: w.t.org.id, runId: w.run.id, reviewerUserId: w.people[1].userId, reviewer: w.people[1].name, selfReview: false, findings: [] };
    await expect(db.payrollReviewRecord.create({ data: { ...base, outcome: "APPROVED", comments: "" } })).rejects.toThrow();
    await expect(db.payrollReviewRecord.create({ data: { ...base, outcome: "RETURNED", comments: "   " } })).rejects.toThrow();
    await expect(db.payrollReviewRecord.create({ data: { ...base, outcome: "PASSED", comments: "x".repeat(2001) } })).rejects.toThrow();
  }, 120_000);
});

describe("who may read the records", () => {
  it("lists a payroll's records in order for people who may see payroll, and shows nothing of another company's", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const other = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await reviewRun(w.people[1], w.run.id, { comments: "Marker-" + uid() });
    await withdrawReview(w.people[1], w.run.id, "Back to the preparer");
    const mine = await reviewRecords(w.people[1], w.run.id);
    expect(mine.map((r) => r.outcome)).toEqual(["PASSED", "RETURNED"]);
    expect(Object.keys(mine[0]).sort()).toEqual(["comments", "createdAt", "findings", "id", "outcome", "reviewer", "reviewerUserId", "selfReview"]);
    await expect(reviewRecords(other.people[1], w.run.id)).rejects.toThrow(/not found/i);
    expect(await reviewRecords(other.people[1], other.run.id)).toEqual([]);
    await expect(reviewRecords(w.t.ctx("EMPLOYEE", null, 9), w.run.id)).rejects.toThrow();
  }, 120_000);
});
