/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-g6-explain-back.md): the compliance dashboard. It only SHOWS what G1 to G5 already record, for the caller's company: the seven policies and the status of their latest review, how each policy's settings compare with the
 * values that review approved, the activation requests waiting, and the compliance findings still open on current payrolls, with filters on the status, the category and the date of the latest review. It never reads an employee, a sickness record or a pay figure.
 */
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { filterPolicies, summarisePolicies, type DashboardFilters, type DashboardPolicy } from "@/lib/compliance-dashboard";
import { OUTCOME_LABELS } from "@/lib/compliance-labels";
import { iso } from "@/lib/dates";
import { assertCan, db } from "./_base";
import { listPolicyRegister } from "./policy-register";

/** The open compliance findings of the company's current payrolls, counted for each policy: a count, never the finding's words. */
export async function openFindingCounts(orgId: string): Promise<Map<string, { open: number; byFollowUp: Record<string, number> }>> {
  const rows = await db.payrollValidationIssue.groupBy({
    by: ["policyRef", "followUp"],
    where: { organizationId: orgId, policyRef: { not: null }, run: { status: { not: "SUPERSEDED" } } },
    _count: { _all: true },
  });
  const out = new Map<string, { open: number; byFollowUp: Record<string, number> }>();
  for (const r of rows) {
    const ref = r.policyRef!;
    const e = out.get(ref) ?? { open: 0, byFollowUp: {} };
    const key = r.followUp ?? "OPEN";
    e.open += r._count._all;
    e.byFollowUp[key] = (e.byFollowUp[key] ?? 0) + r._count._all;
    out.set(ref, e);
  }
  return out;
}

export async function complianceDashboard(ctx: Ctx, filters: DashboardFilters) {
  assertCan(ctx, "policy.view");
  const [reg, findings, openRequests] = await Promise.all([listPolicyRegister(ctx), openFindingCounts(ctx.orgId), db.policyActivation.count({ where: { organizationId: ctx.orgId, status: "REQUESTED" } })]);
  const all: DashboardPolicy[] = reg.policies.map((p) => ({
    ref: p.ref,
    name: p.name,
    category: p.category,
    status: p.status,
    reviewedOn: p.latestReview?.reviewedOn ? iso(p.latestReview.reviewedOn) : null,
    valuesState: p.valuesCheck.state,
    openFindings: findings.get(p.ref)?.open ?? 0,
  }));
  const policies = filterPolicies(all, filters);
  return {
    filters,
    summary: summarisePolicies(policies),
    policies: policies.map((p) => ({ ...p, statusLabel: OUTCOME_LABELS[p.status] ?? p.status })),
    categories: [...new Set(all.map((p) => p.category))].sort(),
    openRequests,
    registerKept: reg.owner.sameCompany ? "the company itself" : "its bureau",
    canGeneratePack: can(ctx.role, "policy.pack.generate"),
  };
}
