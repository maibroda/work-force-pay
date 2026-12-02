/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-g6-explain-back.md): the four compliance reports of the report registry: the payroll policy register, the review history, the activation log and the payroll findings. Each is for people who may see the register
 * (`policy.view`), reads company-level policy records only, and never holds an employee, a sickness record, a pay figure, or the words typed on a request or a finding. They get the registry's screen, print and CSV, and the Excel download.
 */
import type { Ctx } from "@/lib/auth/context";
import { FOLLOW_UP_LABELS, type FollowUp } from "@/lib/compliance-findings";
import { ACTIVATION_STATUS_LABELS, FOUNDER_DECISION_LABELS, OUTCOME_LABELS, VALUES_STATE_LABELS } from "@/lib/compliance-labels";
import { iso } from "@/lib/dates";
import { ACTIVATION_LABELS, type ActivationKind } from "@/lib/policy-activation";
import type { Report } from "@/server/report-registry";
import { assertCan, db } from "./_base";
import { openFindingCounts } from "./compliance-dashboard";
import { listPolicyRegister } from "./policy-register";

const dateOf = (d: Date | null | undefined) => (d ? iso(d) : "");
const inRange = (d: string, from?: string, to?: string) => (!from || d >= from) && (!to || d <= to);

/** Every policy with the status of its latest review, the reviewer and how the settings compare with the approved values. */
export async function policyRegisterReport(ctx: Ctx): Promise<Report> {
  assertCan(ctx, "policy.view");
  const [reg, findings] = await Promise.all([listPolicyRegister(ctx), openFindingCounts(ctx.orgId)]);
  const rows = reg.policies.map((p) => ({
    ref: p.ref,
    policy: p.name,
    category: p.category,
    status: OUTCOME_LABELS[p.status] ?? p.status,
    reviewedOn: dateOf(p.latestReview?.reviewedOn),
    reviewer: p.latestReview?.reviewerName ?? "",
    firm: p.latestReview?.reviewerFirm ?? "",
    settings: VALUES_STATE_LABELS[p.valuesCheck.state] ?? p.valuesCheck.state,
    openFindings: findings.get(p.ref)?.open ?? 0,
  }));
  return {
    title: "Payroll policy register",
    description: "The seven payroll policies, the status of the latest legal review recorded for each, and how the company's settings compare with the values that review approved. A status is what a named person recorded from an adviser's written advice: it is not a legal opinion.",
    usesRun: false,
    filters: [],
    columns: [
      { key: "ref", label: "Ref" },
      { key: "policy", label: "Policy" },
      { key: "category", label: "Category" },
      { key: "status", label: "Review status" },
      { key: "reviewedOn", label: "Latest review" },
      { key: "reviewer", label: "Reviewer" },
      { key: "firm", label: "Firm" },
      { key: "settings", label: "Settings against approved values" },
      { key: "openFindings", label: "Open payroll findings", num: true },
    ],
    rows,
    totals: { openFindings: rows.reduce((a, r) => a + r.openFindings, 0) },
  };
}

/** Every review recorded, newest first, optionally limited to a range of review dates. */
export async function policyReviewsReport(ctx: Ctx, from?: string, to?: string): Promise<Report> {
  assertCan(ctx, "policy.view");
  const reg = await listPolicyRegister(ctx);
  const all = await db.policyReview.findMany({
    where: { policyId: { in: reg.policies.map((p) => p.id) }, outcome: { not: "OUTSTANDING" } },
    include: { policy: { select: { ref: true } }, evidence: { select: { id: true } }, founderDecision: { select: { kind: true } } },
    orderBy: [{ reviewedOn: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  const rows = all
    .filter((r) => (from || to ? !!r.reviewedOn && inRange(iso(r.reviewedOn), from, to) : true))
    .map((r) => ({
      ref: r.policy.ref,
      outcome: OUTCOME_LABELS[r.outcome] ?? r.outcome,
      reviewedOn: dateOf(r.reviewedOn),
      submittedOn: dateOf(r.submittedOn),
      reviewer: r.reviewerName ?? "",
      firm: r.reviewerFirm ?? "",
      capacity: r.reviewerCapacity ?? "",
      evidence: r.evidence.length,
      founderDecision: r.founderDecision ? FOUNDER_DECISION_LABELS[r.founderDecision.kind] ?? r.founderDecision.kind : "",
      enteredBy: r.enteredBy ?? "",
    }));
  return {
    title: "Payroll policy review history",
    description: "Every legal review recorded for the payroll policies, newest first, with the reviewer, the outcome and how many pieces of evidence it rests on. A review is never edited: a later one is a new record.",
    usesRun: false,
    filters: ["dateRange"],
    columns: [
      { key: "ref", label: "Policy" },
      { key: "outcome", label: "Outcome" },
      { key: "reviewedOn", label: "Reviewed" },
      { key: "submittedOn", label: "Submitted" },
      { key: "reviewer", label: "Reviewer" },
      { key: "firm", label: "Firm" },
      { key: "capacity", label: "Capacity" },
      { key: "evidence", label: "Evidence", num: true },
      { key: "founderDecision", label: "Founder's decision" },
      { key: "enteredBy", label: "Entered by" },
    ],
    rows,
    totals: { evidence: rows.reduce((a, r) => a + r.evidence, 0) },
  };
}

/** Every request to switch hourly pay or the recovery on in a production company, refused ones too: who asked, the result, who decided. Never the reason typed. */
export async function policyActivationsReport(ctx: Ctx, from?: string, to?: string): Promise<Report> {
  assertCan(ctx, "policy.view");
  const all = await db.policyActivation.findMany({ where: { organizationId: ctx.orgId }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }] });
  const rows = all
    .filter((a) => inRange(iso(a.requestedAt), from, to))
    .map((a) => ({
      switch: ACTIVATION_LABELS[a.kind as ActivationKind]?.title ?? a.kind,
      result: ACTIVATION_STATUS_LABELS[a.status] ?? a.status,
      requestedBy: a.requestedBy,
      requestedOn: iso(a.requestedAt),
      decidedBy: a.decidedBy ?? "",
      decidedOn: dateOf(a.decidedAt),
    }));
  return {
    title: "Payroll policy activation log",
    description: "Every request to switch hourly pay or the recovery of overpaid holiday pay on in a production company, including the refused ones: who asked, the result, and who decided. The reasons typed are not shown here.",
    usesRun: false,
    filters: ["dateRange"],
    columns: [
      { key: "switch", label: "Switch" },
      { key: "result", label: "Result" },
      { key: "requestedBy", label: "Asked by" },
      { key: "requestedOn", label: "Asked on" },
      { key: "decidedBy", label: "Decided by" },
      { key: "decidedOn", label: "Decided on" },
    ],
    rows,
  };
}

/** The compliance findings still open on the company's current payrolls: the policy, the payroll, who owns it and the follow-up. Never the finding's words or a note. */
export async function policyFindingsReport(ctx: Ctx): Promise<Report> {
  assertCan(ctx, "policy.view");
  const all = await db.payrollValidationIssue.findMany({
    where: { organizationId: ctx.orgId, policyRef: { not: null }, run: { status: { not: "SUPERSEDED" } } },
    include: { run: { select: { status: true, type: true, runNumber: true, period: { select: { name: true } } } } },
    orderBy: [{ policyRef: "asc" }, { createdAt: "desc" }],
    take: 1000,
  });
  const rows = all.map((f) => ({
    policy: f.policyRef ?? "",
    payroll: `${f.run.period.name}, ${f.run.type === "SUPPLEMENTARY" ? `supplementary #${f.run.runNumber}` : "regular"}`,
    runStatus: f.run.status.toLowerCase().replace(/_/g, " "),
    followUp: FOLLOW_UP_LABELS[(f.followUp ?? "OPEN") as FollowUp],
    owner: f.assignedTo ?? "",
    updatedOn: dateOf(f.followUpAt),
  }));
  return {
    title: "Payroll compliance findings",
    description: "The compliance findings still open on current payrolls, one for each policy that holds a payroll back, with the owner and the follow-up status. The follow-up is for tracking only: it never clears a finding.",
    usesRun: false,
    filters: [],
    columns: [
      { key: "policy", label: "Policy" },
      { key: "payroll", label: "Payroll" },
      { key: "runStatus", label: "Payroll status" },
      { key: "followUp", label: "Follow-up" },
      { key: "owner", label: "Owner" },
      { key: "updatedOn", label: "Last updated" },
    ],
    rows,
  };
}
