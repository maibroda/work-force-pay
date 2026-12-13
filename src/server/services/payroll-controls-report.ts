/**
 * The owner's payroll controls report (the last piece of payroll governance step 3, docs/plans/payroll-governance-plan.md).
 *
 * Read-only. It gathers, for ONE company, what the earlier steps already record and puts it on one page for the Tenant Owner (a Company Administrator) and the auditor:
 *   - the Tenant Owner, and whether they can still act as one;
 *   - who can run payroll now, whether that makes the company small, and every change to that inside the period (the audit log entries written by `trackingEligibility`);
 *   - the sole-operator approvals, where each independent review stands, and the reviews that recorded concerns;
 *   - reconciliation waivers and their follow-ups, and critical findings;
 *   - posted payrolls that are neither reconciled nor covered by an approved waiver.
 * `attentionItems` (lib/payroll/controls-report.ts) turns the numbers into the short list of what needs looking at. Nothing is written, nothing changes.
 */
import type { Ctx } from "@/lib/auth/context";
import { isReconciledOrWaived } from "@/lib/payroll/archiving";
import { can } from "@/lib/auth/permissions";
import { attentionItems, RESPONSIBILITY_LABELS, windowStart, type ReportDays } from "@/lib/payroll/controls-report";
import { PAYROLL_CONTROL_PERMISSIONS } from "@/lib/payroll/small-company";
import { criticalLabel } from "@/lib/payroll/reconciliation-waiver";
import { koboToString, toKobo } from "@/lib/money-exact";
import { runStatusesFrom, runStatusRank } from "@/lib/run-status";
import { assertCan, db } from "./_base";
import { payrollReviewRequired } from "./payroll-controls";
import { payrollControlPeople, smallCompanyFor } from "./payroll-staff";
import { currentOwner, ownershipHistory } from "./tenant-owner";
import { exceptionReviewTracking } from "./sole-operator";
import { waiverFollowUpTracking } from "./reconciliation-waiver";

/** On screen long lists are cut here; the counts above them are always complete. A download asks for more rows (the same report, not a second one). */
export const SCREEN_ROWS = 25;
export const EXPORT_ROWS = 1000;

const runLabel = (r: { runNumber: number; period: { name: string } }) => `${r.period.name} run ${r.runNumber}`;
type Counts = { count: number; eligible: boolean };
const asCounts = (v: unknown): Counts => {
  const o = (v ?? {}) as { count?: unknown; eligible?: unknown };
  return { count: typeof o.count === "number" ? o.count : 0, eligible: o.eligible === true };
};

export async function controlsReport(ctx: Ctx, days: ReportDays = 90, now: Date = new Date(), opts: { rows?: number } = {}) {
  assertCan(ctx, "payroll.controls.report");
  const org = ctx.orgId;
  const since = windowStart(days, now);
  const ROWS = opts.rows ?? SCREEN_ROWS;

  const [company, people, activityRuns, runRows, owner, history, staff, reviewRequired, staffAudit, exceptionTracking, exceptionRows, concerns, waiverTracking, waivers, findingRows, openFindings, posted] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: org }, select: { name: true } }),
    payrollControlPeople(org, db, now),
    // every payroll with a step recorded in the period (not cut at ROWS): the activity counts per person must be complete
    db.payrollRun.findMany({
      where: { organizationId: org, OR: [{ calculatedAt: { gte: since } }, { reviewedAt: { gte: since } }, { approvedAt: { gte: since } }, { tieOutAt: { gte: since } }] },
      select: { preparedByUserIds: true, calculatedAt: true, reviewedByUserId: true, reviewedAt: true, approvedByUserId: true, approvedAt: true, tieOutByUserId: true, tieOutAt: true },
    }),
    db.payrollRun.findMany({
      where: { organizationId: org, status: { notIn: ["DRAFT", "SUPERSEDED"] }, OR: [{ calculatedAt: { gte: since } }, { reviewedAt: { gte: since } }, { approvedAt: { gte: since } }, { tieOutAt: { gte: since } }, { status: { in: runStatusesFrom("LOCKED") }, tieOutAt: null }] },
      select: {
        id: true, status: true, runNumber: true, period: { select: { name: true } },
        calculatedBy: true, calculatedAt: true, reviewedBy: true, reviewedAt: true, approvedBy: true, approvedAt: true, tieOutBy: true, tieOutAt: true, archivedAt: true, selfReviewed: true, selfApprovedException: true,
      },
      orderBy: [{ period: { endDate: "desc" } }, { runNumber: "desc" }],
      take: ROWS,
    }),
    currentOwner(org, db, now),
    ownershipHistory(org),
    smallCompanyFor(org),
    payrollReviewRequired(org),
    db.auditLog.findMany({ where: { organizationId: org, action: "PAYROLL_SMALL_COMPANY_CHANGED", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: ROWS }),
    exceptionReviewTracking(org, now),
    db.approvalException.findMany({
      where: { organizationId: org, OR: [{ requestedAt: { gte: since } }, { status: "USED", reviewStatus: "OUTSTANDING" }] },
      include: { run: { select: { runNumber: true, period: { select: { name: true } } } } },
      orderBy: { requestedAt: "desc" },
      take: ROWS,
    }),
    db.approvalException.count({ where: { organizationId: org, reviewOutcome: "CONCERNS", reviewedAt: { gte: since } } }),
    waiverFollowUpTracking(org, now),
    db.reconciliationWaiver.findMany({
      where: { organizationId: org, requestedAt: { gte: since } },
      include: { run: { select: { runNumber: true, period: { select: { name: true } } } } },
      orderBy: { requestedAt: "desc" },
      take: ROWS,
    }),
    db.reconciliationFinding.findMany({
      where: { organizationId: org, OR: [{ status: "OPEN" }, { raisedAt: { gte: since } }, { resolvedAt: { gte: since } }] },
      include: { run: { select: { runNumber: true, period: { select: { name: true } } } } },
      orderBy: { raisedAt: "desc" },
      take: ROWS,
    }),
    db.reconciliationFinding.count({ where: { organizationId: org, status: "OPEN" } }),
    db.payrollRun.findMany({
      where: { organizationId: org, status: { in: runStatusesFrom("LOCKED") } },
      select: { id: true, status: true, runNumber: true, period: { select: { name: true } }, reconciliationWaivers: { where: { status: "APPROVED", live: true }, select: { id: true } } },
      orderBy: [{ period: { endDate: "desc" } }, { runNumber: "desc" }],
    }),
  ]);
  const [raisedInWindow, resolvedInWindow] = await Promise.all([
    db.reconciliationFinding.count({ where: { organizationId: org, raisedAt: { gte: since } } }),
    db.reconciliationFinding.count({ where: { organizationId: org, resolvedAt: { gte: since } } }),
  ]);

  // The two-person route (founder decision D3): payrolls approved after the preparer reviewed their own, with what the approver said they examined. approveRun writes this in the audit
  // entry of the approval, so the report reads it from there; the count is complete, the list is cut at ROWS.
  const twoPersonWhere = { organizationId: org, action: "PAYROLL_APPROVAL", entity: "PayrollRun", createdAt: { gte: since }, newValue: { path: ["compensatingControl"], equals: true } };
  const [twoPersonCount, twoPersonRows] = await Promise.all([
    db.auditLog.count({ where: twoPersonWhere }),
    db.auditLog.findMany({ where: twoPersonWhere, select: { entityId: true, userName: true, createdAt: true, newValue: true }, orderBy: { createdAt: "desc" }, take: ROWS }),
  ]);
  const twoPersonRuns = new Map(
    (await db.payrollRun.findMany({ where: { organizationId: org, id: { in: twoPersonRows.map((a) => a.entityId ?? "") } }, select: { id: true, runNumber: true, period: { select: { name: true } }, calculatedBy: true } })).map((r) => [r.id, r]),
  );
  const twoPerson = {
    count: twoPersonCount,
    items: twoPersonRows.flatMap((a) => {
      const run = a.entityId ? twoPersonRuns.get(a.entityId) : undefined;
      if (!run) return [];
      const examination = (a.newValue as { examination?: unknown } | null)?.examination;
      return [{ runId: run.id, label: runLabel(run), preparedBy: run.calculatedBy, approvedBy: a.userName, approvedAt: a.createdAt, examination: typeof examination === "string" ? examination : "" }];
    }),
  };

  const reviewStateById = new Map(exceptionTracking.items.map((i) => [i.id, i]));
  const unsettled = posted.filter((r) => !isReconciledOrWaived(r.status, r.reconciliationWaivers.length > 0));
  const settledRank = runStatusRank("RECONCILED");
  const postedSummary = {
    unsettled: unsettled.length,
    items: unsettled.slice(0, ROWS).map((r) => ({ runId: r.id, label: runLabel(r), status: r.status })),
    reconciled: posted.filter((r) => runStatusRank(r.status) === settledRank).length,
    archived: posted.filter((r) => runStatusRank(r.status) > settledRank).length,
    waived: posted.filter((r) => runStatusRank(r.status) < settledRank && r.reconciliationWaivers.length > 0).length,
  };

  const exceptions = {
    outstanding: exceptionTracking.outstanding,
    overdue: exceptionTracking.overdue,
    withConcerns: concerns,
    items: exceptionRows.map((e) => ({
      id: e.id,
      runId: e.runId,
      label: runLabel(e.run),
      requestedBy: e.requestedBy,
      requestedAt: e.requestedAt,
      status: e.status,
      usedAt: e.usedAt,
      revokeReason: e.revokeReason,
      review: reviewStateById.get(e.id)?.state ?? null,
      reviewDueOn: e.reviewDueOn,
      reviewedBy: e.reviewedBy,
      outcome: e.reviewOutcome,
    })),
  };

  return {
    company: company.name,
    generatedAt: now,
    days,
    since,
    rowsLimit: ROWS,
    attention: attentionItems({
      owner: owner.status,
      reviewRequired,
      payrollUsers: staff.count,
      exceptionsOutstanding: exceptions.outstanding,
      exceptionsOverdue: exceptions.overdue,
      exceptionReviewsWithConcerns: concerns,
      waiverFollowUpsOpen: waiverTracking.open,
      waiverFollowUpsOverdue: waiverTracking.overdue,
      openCriticalFindings: openFindings,
      unsettledPosted: postedSummary.unsettled,
      twoPersonApprovals: twoPerson.count,
    }),
    owner: {
      status: owner.status,
      current: owner.owner ? { name: owner.owner.user.name, email: owner.owner.user.email, since: owner.owner.designatedAt, designatedBy: owner.owner.designatedBy } : null,
      history: history.slice(0, 5).map((h) => ({ name: h.user.name, designatedAt: h.designatedAt, designatedBy: h.designatedBy, endedAt: h.endedAt, endKind: h.endKind, endReason: h.endReason })),
    },
    staff: {
      count: staff.count,
      max: staff.max,
      smallCompany: staff.eligible,
      reviewRequired,
      people: people.map((p) => {
        const inWindow = (d: Date | null) => !!d && d >= since;
        return {
          id: p.id,
          name: p.name,
          role: p.role,
          external: p.external,
          counted: p.counted,
          reason: p.reason,
          responsibilities: PAYROLL_CONTROL_PERMISSIONS.filter((perm) => can(p.role, perm)).map((perm) => RESPONSIBILITY_LABELS[perm]),
          calculated: activityRuns.filter((r) => r.preparedByUserIds.includes(p.id) && inWindow(r.calculatedAt)).length,
          reviewed: activityRuns.filter((r) => r.reviewedByUserId === p.id && inWindow(r.reviewedAt)).length,
          approved: activityRuns.filter((r) => r.approvedByUserId === p.id && inWindow(r.approvedAt)).length,
          tiedOut: activityRuns.filter((r) => r.tieOutByUserId === p.id && inWindow(r.tieOutAt)).length,
        };
      }),
    },
    payrolls: runRows.map((r) => ({
      runId: r.id,
      label: runLabel(r),
      status: r.status,
      calculatedBy: r.calculatedBy,
      calculatedAt: r.calculatedAt,
      reviewedBy: r.reviewedBy,
      reviewedAt: r.reviewedAt,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
      reconciledBy: r.tieOutBy,
      reconciledAt: r.tieOutAt,
      archivedAt: r.archivedAt,
      selfReviewed: r.selfReviewed,
      selfApprovedException: r.selfApprovedException,
    })),
    staffChanges: staffAudit.map((a) => {
      const nv = (a.newValue ?? {}) as { before?: unknown; after?: unknown; cause?: unknown };
      return { when: a.createdAt, by: a.userName, cause: typeof nv.cause === "string" ? nv.cause : "", before: asCounts(nv.before), after: asCounts(nv.after) };
    }),
    exceptions,
    twoPerson,
    waivers: {
      followUpsOpen: waiverTracking.open,
      followUpsOverdue: waiverTracking.overdue,
      followUps: waiverTracking.items,
      requested: waivers.map((w) => ({ id: w.id, runId: w.runId, label: runLabel(w.run), status: w.status, requestedBy: w.requestedBy, requestedAt: w.requestedAt, decidedBy: w.decidedBy, decidedAt: w.decidedAt, difference: koboToString(toKobo(w.differenceTotal)), followUpStatus: w.followUpStatus, followUpDueOn: w.followUpDueOn })),
    },
    findings: {
      open: openFindings,
      raisedInWindow,
      resolvedInWindow,
      items: findingRows.map((f) => ({
        id: f.id,
        runId: f.runId,
        label: runLabel(f.run),
        category: criticalLabel(f.category),
        description: f.description,
        status: f.status,
        raisedBy: f.raisedBy,
        raisedAt: f.raisedAt,
        resolvedBy: f.resolvedBy,
        resolvedAt: f.resolvedAt,
        resolution: f.resolution,
      })),
    },
    posted: postedSummary,
  };
}
