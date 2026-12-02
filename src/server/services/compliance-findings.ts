/**
 * Legal governance, PIECE G4 (docs/plans/legal-governance-g4-explain-back.md; the founder's choices of 2026-12-03): the compliance findings of a payroll, with an OWNER and a FOLLOW-UP status that payroll and finance people (and the administrators) can set.
 *
 * A compliance finding is a payroll finding about a policy (it has a policy reference): the gate's "this payroll uses a policy whose review is not approved" finding, one for each policy. The follow-up is for TRACKING ONLY. It never clears a finding,
 * never overrides one and never unblocks a payroll: the payroll's own refusal at submit, approve and lock does not look at it. A finding clears only when the payroll is calculated again and the gate is open. Every change is audited with ids and
 * statuses, never the note. Everything is for the caller's company only; another company's finding is "not found".
 */
import type { Ctx } from "@/lib/auth/context";
import { validateFollowUpUpdate, type FollowUp } from "@/lib/compliance-findings";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";

/** The compliance findings of the company's payrolls that have not been replaced by a newer calculation, newest first. */
export async function listComplianceFindings(ctx: Ctx) {
  assertCan(ctx, "policy.view");
  return db.payrollValidationIssue.findMany({
    where: { organizationId: ctx.orgId, policyRef: { not: null }, run: { status: { not: "SUPERSEDED" } } },
    include: { run: { select: { id: true, status: true, type: true, runNumber: true, period: { select: { name: true } } } } },
    orderBy: [{ createdAt: "desc" }, { policyRef: "asc" }],
    take: 300,
  });
}

/** The people a finding can be given to: active users of the company. */
export async function listFindingAssignees(ctx: Ctx) {
  assertCan(ctx, "policy.view");
  return db.user.findMany({ where: { organizationId: ctx.orgId, active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
}

/**
 * Gives a compliance finding an owner (or takes the owner off, with an empty one) and sets its follow-up status, with an optional short note. Tracking only: it changes nothing about whether the payroll can go on.
 * `assignToUserId` left out keeps the owner as it is.
 */
export async function updateComplianceFinding(ctx: Ctx, issueId: string, input: { assignToUserId?: string | null; followUp: string; note?: string | null }) {
  assertCan(ctx, "policy.findings.manage");
  const problems = validateFollowUpUpdate({ followUp: input.followUp, note: input.note });
  if (problems.length) throw new BusinessError(problems.join(" "));
  return db.$transaction(async (tx) => {
    const issue = await tx.payrollValidationIssue.findFirst({ where: { id: issueId, organizationId: ctx.orgId, policyRef: { not: null } } });
    if (!issue) throw new BusinessError("That compliance finding was not found.");
    let owner: { assignedTo: string | null; assignedToUserId: string | null; assignedAt: Date | null } = { assignedTo: issue.assignedTo, assignedToUserId: issue.assignedToUserId, assignedAt: issue.assignedAt };
    if (input.assignToUserId !== undefined) {
      if (input.assignToUserId === null || input.assignToUserId === "") owner = { assignedTo: null, assignedToUserId: null, assignedAt: null };
      else if (input.assignToUserId !== issue.assignedToUserId) {
        const user = await tx.user.findFirst({ where: { id: input.assignToUserId, organizationId: ctx.orgId, active: true }, select: { id: true, name: true } });
        if (!user) throw new BusinessError("That person was not found among the active users of this company.");
        owner = { assignedTo: user.name, assignedToUserId: user.id, assignedAt: new Date() };
      }
    }
    const row = await tx.payrollValidationIssue.update({
      where: { id: issueId },
      data: { ...owner, followUp: input.followUp as FollowUp, followUpNote: input.note?.trim() || null, followUpBy: ctx.name, followUpByUserId: ctx.userId, followUpAt: new Date() },
    });
    await logAudit(
      ctx,
      {
        action: "COMPLIANCE_FINDING_UPDATED",
        entity: "PayrollValidationIssue",
        entityId: issueId,
        oldValue: { followUp: issue.followUp, assignedToUserId: issue.assignedToUserId },
        newValue: { policy: issue.policyRef, runId: issue.runId, followUp: input.followUp, assignedToUserId: owner.assignedToUserId },
      },
      tx,
    );
    return row;
  });
}
