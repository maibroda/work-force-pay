/**
 * The sole-operator exception (payroll governance step 3b, docs/plans/payroll-governance-plan.md).
 *
 * A company with EXACTLY ONE person who can run payroll cannot get a second person to approve it. Its Tenant Owner, who is that one person, may ask for approval authority over ONE
 * payroll run: acknowledging it, giving a reason, and with the system checking the conditions (src/lib/payroll/sole-operator.ts) now and again at the moment of approval. It changes no
 * permanent permission and is not counted as a payroll user. The approved payroll is flagged, and an independent review must follow within five working days; outstanding and overdue
 * reviews are tracked (shown, not enforced: an overdue review does not stop the next exception, because that would stop the company paying its staff).
 *
 * The database approval guard (wfp_guard_payroll_approval) allows the preparer to approve ONLY when the run is flagged and a live exception for that person exists.
 */
import type { Ctx } from "@/lib/auth/context";
import { reviewDueDate, reviewState, soleOperatorProblems, type ReviewState } from "@/lib/payroll/sole-operator";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { revokeActiveExceptions } from "./approval-exception-store";
import { smallCompanyFor } from "./payroll-staff";
import { currentOwner } from "./tenant-owner";

const OPEN_STATUSES = ["CALCULATED", "REVIEWED", "PENDING_APPROVAL"];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Whether this person may have the exception right now, and if not, why. */
export async function soleOperatorEligibility(orgId: string, requesterUserId: string, client: Tx | typeof db = db) {
  const [owner, small] = await Promise.all([currentOwner(orgId, client), smallCompanyFor(orgId, client)]);
  const problems = soleOperatorProblems({
    ownerStatus: owner.status,
    controlUserCount: small.count,
    requesterIsOwner: !!owner.owner && owner.owner.userId === requesterUserId,
    soleUserIsOwner: small.count === 1 && !!owner.owner && small.userIds[0] === owner.owner.userId,
  });
  return { eligible: problems.length === 0, problems };
}

/** The Tenant Owner asks for approval authority over this one payroll. */
export async function requestException(ctx: Ctx, runId: string, acknowledged: boolean, reason: string) {
  assertCan(ctx, "payroll.exception.request");
  if (!acknowledged) throw new BusinessError("Acknowledge that you are being given authority to approve a payroll you prepared yourself, for this one payroll only, with an independent review to follow.");
  const why = reason.trim();
  if (!why) throw new BusinessError("Give the reason for asking for the exception.");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, include: { period: { select: { name: true } } } });
  if (!run) throw new BusinessError("Payroll run not found.");
  if (!OPEN_STATUSES.includes(run.status)) throw new BusinessError("An exception can only be requested for a payroll that is not yet approved.");
  const el = await soleOperatorEligibility(ctx.orgId, ctx.userId);
  if (!el.eligible) throw new BusinessError(el.problems.join(" "));
  if (await db.approvalException.findFirst({ where: { runId, live: true }, select: { id: true } })) throw new BusinessError("This payroll already has a sole-operator exception.");
  const acknowledgement =
    `I, ${ctx.name}, acknowledge that I am the only person who can run payroll in this company, that I prepared payroll run #${run.runNumber} for ${run.period.name} myself, ` +
    `that I am being given authority to approve it for this one payroll only, that nothing about my permanent permissions changes, and that an independent review must follow within five working days.`;
  const created = await db.$transaction(async (tx) => {
    const e = await tx.approvalException.create({
      data: { organizationId: ctx.orgId, runId, requestedByUserId: ctx.userId, requestedBy: ctx.name, reason: why, acknowledgement, controlUserCount: 1, calculationCount: run.calculationCount, status: "ACTIVE", live: true },
    });
    await logAudit(ctx, { action: "APPROVAL_EXCEPTION_GRANTED", entity: "PayrollRun", entityId: runId, newValue: { exceptionId: e.id, controlUserCount: 1, calculationCount: run.calculationCount }, reason: why }, tx);
    return e;
  });
  return created;
}

/** The owner gives up an exception they have not used. */
export async function cancelException(ctx: Ctx, exceptionId: string, reason: string) {
  assertCan(ctx, "payroll.exception.request");
  const why = reason.trim();
  if (!why) throw new BusinessError("Give the reason for cancelling the exception.");
  const e = await db.approvalException.findFirst({ where: { id: exceptionId, organizationId: ctx.orgId } });
  if (!e) throw new BusinessError("Sole-operator exception not found.");
  if (e.requestedByUserId !== ctx.userId) throw new BusinessError("Only the owner who asked for the exception can cancel it.");
  if (e.status !== "ACTIVE") throw new BusinessError("Only an exception that has not been used can be cancelled.");
  await db.$transaction((tx) => revokeActiveExceptions(ctx, why, { runId: e.runId, tx }));
}

/**
 * The exception that lets THIS person act on THIS payroll right now, or null. It must be live and unused, theirs, for the figures as they stand (a recalculation voids it), and the
 * conditions must still hold at this moment (still exactly one payroll user, still the owner).
 */
export async function selfApprovalAuthority(ctx: Ctx, run: { id: string; calculationCount: number }, client: Tx | typeof db = db) {
  const e = await client.approvalException.findFirst({ where: { runId: run.id, organizationId: ctx.orgId, status: "ACTIVE", live: true, requestedByUserId: ctx.userId } });
  if (!e || e.calculationCount !== run.calculationCount) return null;
  return (await soleOperatorEligibility(ctx.orgId, ctx.userId, client)).eligible ? e : null;
}

/** The payroll has been approved under the exception: it is used, and the independent review falls due. */
export async function markExceptionUsed(ctx: Ctx, exceptionId: string, runId: string, tx: Tx, now: Date = new Date()) {
  const dueOn = reviewDueDate(isoDay(now));
  await tx.approvalException.update({ where: { id: exceptionId }, data: { status: "USED", usedAt: now, reviewStatus: "OUTSTANDING", reviewDueOn: dueOn } });
  await logAudit(ctx, { action: "APPROVAL_EXCEPTION_USED", entity: "PayrollRun", entityId: runId, newValue: { exceptionId, reviewDueOn: dueOn } }, tx);
}

/** The independent review: someone who did not prepare, submit or approve the payroll, who holds the review permission (including an authorised external accountant). */
export async function completeIndependentReview(ctx: Ctx, exceptionId: string, outcome: "CONFIRMED" | "CONCERNS", notes: string, now: Date = new Date()) {
  assertCan(ctx, "payroll.review");
  const e = await db.approvalException.findFirst({ where: { id: exceptionId, organizationId: ctx.orgId }, include: { run: { select: { preparedByUserIds: true, submittedByUserId: true, approvedByUserId: true } } } });
  if (!e) throw new BusinessError("Sole-operator exception not found.");
  if (e.status === "ACTIVE") throw new BusinessError("The payroll has not been approved under this exception yet, so there is nothing to review.");
  if (e.status !== "USED" || e.reviewStatus === "CANCELLED") throw new BusinessError("No independent review is due for this exception.");
  if (e.reviewStatus === "COMPLETED") throw new BusinessError("This exception has already been reviewed.");
  const n = notes.trim();
  if (!n) throw new BusinessError("Give the notes of the review: what you checked and what you found.");
  if (outcome !== "CONFIRMED" && outcome !== "CONCERNS") throw new BusinessError("The outcome is either confirmed or concerns.");
  const involved = new Set([e.requestedByUserId, ...e.run.preparedByUserIds, e.run.submittedByUserId, e.run.approvedByUserId].filter(Boolean) as string[]);
  if (involved.has(ctx.userId)) throw new BusinessError("The independent review has to be done by someone who did not prepare, submit or approve this payroll.");
  await db.$transaction(async (tx) => {
    await tx.approvalException.update({ where: { id: e.id }, data: { reviewStatus: "COMPLETED", reviewedAt: now, reviewedBy: ctx.name, reviewedByUserId: ctx.userId, reviewOutcome: outcome, reviewNotes: n } });
    await logAudit(ctx, { action: "APPROVAL_EXCEPTION_REVIEWED", entity: "PayrollRun", entityId: e.runId, newValue: { exceptionId: e.id, outcome, late: !!e.reviewDueOn && isoDay(now) > e.reviewDueOn } }, tx);
  });
}

export type ExceptionReviewItem = {
  id: string;
  runId: string;
  runNumber: number;
  periodName: string;
  approvedBy: string | null;
  usedAt: Date | null;
  dueOn: string;
  state: ReviewState;
  outcome: string | null;
  reviewedBy: string | null;
};

/** Every payroll approved under the exception and where its independent review stands: outstanding, overdue or completed. This company only. */
export async function exceptionReviewTracking(orgId: string, now: Date = new Date()) {
  const rows = await db.approvalException.findMany({
    where: { organizationId: orgId, status: "USED", reviewStatus: { in: ["OUTSTANDING", "COMPLETED"] } },
    include: { run: { select: { runNumber: true, approvedBy: true, period: { select: { name: true } } } } },
    orderBy: { usedAt: "desc" },
  });
  const today = isoDay(now);
  const items: ExceptionReviewItem[] = rows.map((r) => ({
    id: r.id,
    runId: r.runId,
    runNumber: r.run.runNumber,
    periodName: r.run.period.name,
    approvedBy: r.run.approvedBy,
    usedAt: r.usedAt,
    dueOn: r.reviewDueOn ?? "",
    state: reviewState(r.reviewDueOn ?? "", r.reviewStatus === "COMPLETED", today),
    outcome: r.reviewOutcome,
    reviewedBy: r.reviewedBy,
  }));
  return { items, outstanding: items.filter((i) => i.state !== "COMPLETED").length, overdue: items.filter((i) => i.state === "OVERDUE").length };
}

/** The live exception on a payroll, if any (for the payroll's page). */
export async function liveExceptionForRun(orgId: string, runId: string) {
  return db.approvalException.findFirst({ where: { organizationId: orgId, runId, live: true } });
}
