/**
 * The payroll review record (payroll controls phase 2, piece P4; requirement 4c of docs/plans/payroll-controls-phase2-plan.md).
 *
 * Every review of a payroll writes one record in the same step as the review itself: who reviewed, when, the outcome (PASSED, or RETURNED when a reviewer takes their review back), the
 * reviewer's note, whether the preparer reviewed their own payroll, and the findings still open at that moment (ids and codes only). A record is never changed or removed: the database
 * refuses it. Where payroll controls are on, approval needs the record of the CURRENT review: the latest record is a pass by the person the payroll says reviewed it.
 *
 * Nothing is back-filled. A payroll reviewed before this existed has no record; it has to be reviewed again (withdraw the review, review it, submit it) before it can be approved.
 */
import type { Ctx } from "@/lib/auth/context";
import { reviewCommentProblem, summariseFindings, type ReviewOutcome } from "@/lib/payroll/review-record";
import { assertCan, BusinessError, db, type Tx } from "./_base";

/** What would stop a review note being written, as a message to show: thrown BEFORE anything changes. */
export function assertReviewNote(outcome: ReviewOutcome, comments: string | undefined | null, openFindings = 0) {
  const problem = reviewCommentProblem(outcome, comments, openFindings);
  if (problem) throw new BusinessError(problem);
}

/**
 * Writes the record of one review. Pass the transaction the review's status change runs in. The findings still open are read here, in that same transaction, and a pass with findings
 * open and no note is refused here, so the review is rolled back with it (nothing is half done). The findings themselves are only read: they are never changed.
 */
export async function writeReviewRecord(tx: Tx, ctx: Ctx, v: { runId: string; outcome: ReviewOutcome; comments?: string | null; selfReview: boolean }) {
  const issues = await tx.payrollValidationIssue.findMany({
    where: { runId: v.runId, organizationId: ctx.orgId, resolved: false, overridden: false },
    select: { id: true, category: true, severity: true, code: true, resolved: true, overridden: true },
  });
  const findings = summariseFindings(issues);
  assertReviewNote(v.outcome, v.comments, findings.length);
  return tx.payrollReviewRecord.create({
    data: {
      organizationId: ctx.orgId,
      runId: v.runId,
      outcome: v.outcome,
      reviewerUserId: ctx.userId,
      reviewer: ctx.name,
      selfReview: v.selfReview,
      comments: (v.comments ?? "").trim(),
      findings,
    },
    select: { id: true },
  });
}

/**
 * Whether the payroll's current review has its record: the latest record is a PASSED by the person the run says reviewed it. Returns a message to show when it does not, or null.
 * Only asked where payroll controls are on and the approval is not the sole-operator exception (which stands in for the review).
 */
export async function reviewRecordProblem(run: { id: string; reviewedByUserId: string | null }): Promise<string | null> {
  const latest = await db.payrollReviewRecord.findFirst({ where: { runId: run.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { outcome: true, reviewerUserId: true } });
  if (latest && latest.outcome === "PASSED" && latest.reviewerUserId === run.reviewedByUserId) return null;
  return "This payroll has no review record for its current review (it was reviewed before records were kept, or the record does not match). Send it back, review it again so the review is recorded, and submit it again.";
}

/** A payroll's review records, oldest first: for people who may see payroll. Another company's payroll is "not found". */
export async function reviewRecords(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.view");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true } });
  if (!run) throw new BusinessError("Payroll run not found.");
  return db.payrollReviewRecord.findMany({
    where: { runId, organizationId: ctx.orgId },
    select: { id: true, outcome: true, reviewerUserId: true, reviewer: true, selfReview: true, comments: true, findings: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}
