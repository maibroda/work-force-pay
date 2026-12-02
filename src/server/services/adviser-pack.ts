/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-g6-explain-back.md; the founder's choices of 2026-12-03): gathers the Legal Adviser Pack and renders it as a PDF or an Excel workbook. ONLY the founder and the company administrator may generate it, and every download is
 * audited with who, the format and counts, never the content.
 *
 * THIS FILE READS COMPANY-LEVEL POLICY RECORDS ONLY: the policy register (policies, reviews, evidence, the founder's decisions, the approved values), the company's settings through the register, the activation requests, and COUNTS of compliance findings. It never reads an
 * employee, a sickness record, a certificate, a pay figure, or the words typed on an activation request or a finding. A guard test lists the tables this file may touch. Everything is for the caller's company (or its bureau's register).
 */
import type { Ctx } from "@/lib/auth/context";
import { adviserPackPdf, adviserPackWorkbook, ADVISER_QUESTIONS, PACK_STATEMENT, type AdviserPack, type PackPolicy, type PackReview } from "@/lib/adviser-pack";
import { ACTIVATION_STATUS_LABELS, FOUNDER_DECISION_LABELS, OUTCOME_LABELS, VALUES_STATE_LABELS } from "@/lib/compliance-labels";
import { iso } from "@/lib/dates";
import { ACTIVATION_LABELS, type ActivationKind } from "@/lib/policy-activation";
import { POLICY_REFS, type PolicyRef } from "@/lib/policy-register";
import { formatValue, POLICY_VALUE_FIELDS, type Scalar } from "@/lib/policy-values";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { openFindingCounts } from "./compliance-dashboard";
import { productionFacts } from "./policy-gate";
import { getPolicy, listPolicyRegister } from "./policy-register";

const dateOf = (d: Date | null | undefined) => (d ? iso(d) : null);

/** The values a review recorded, in words, in the order of the policy's settings. */
function valuesInWords(ref: PolicyRef, values: unknown): Array<{ label: string; value: string }> | null {
  if (!values || typeof values !== "object" || Array.isArray(values)) return null;
  const v = values as Record<string, Scalar>;
  const out = POLICY_VALUE_FIELDS[ref].filter((f) => v[f.key] !== undefined).map((f) => ({ label: f.label, value: formatValue(f, v[f.key]) }));
  return out.length ? out : null;
}

/** Gathers the pack. The founder and the company administrator only. */
export async function adviserPackData(ctx: Ctx): Promise<AdviserPack> {
  assertCan(ctx, "policy.pack.generate");
  const [reg, details, activations, findings, facts, org] = await Promise.all([
    listPolicyRegister(ctx),
    Promise.all(POLICY_REFS.map((ref) => getPolicy(ctx, ref))),
    db.policyActivation.findMany({ where: { organizationId: ctx.orgId }, orderBy: [{ requestedAt: "asc" }, { id: "asc" }] }),
    openFindingCounts(ctx.orgId),
    productionFacts(ctx.orgId),
    db.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } }),
  ]);
  const policies: PackPolicy[] = POLICY_REFS.map((ref) => {
    const row = reg.policies.find((p) => p.ref === ref)!;
    const detail = details.find((p) => p.ref === ref)!;
    const reviews: PackReview[] = detail.reviews
      // the record the software makes before any review ("outstanding", no reviewer) is not a review
      .filter((r) => r.outcome !== "OUTSTANDING")
      .map((r) => ({
        outcome: r.outcome,
        outcomeLabel: OUTCOME_LABELS[r.outcome] ?? r.outcome,
        reviewerName: r.reviewerName,
        reviewerFirm: r.reviewerFirm,
        reviewerCapacity: r.reviewerCapacity,
        submittedOn: dateOf(r.submittedOn),
        reviewedOn: dateOf(r.reviewedOn),
        approvedWording: r.approvedWording,
        requiredAmendments: r.requiredAmendments,
        enteredBy: r.enteredBy,
        evidence: r.evidence.map((e) => ({ title: e.title, reference: e.reference, description: e.description })),
        approvedValues: valuesInWords(ref, r.approvedValues),
        founderDecision: r.founderDecision
          ? { kind: FOUNDER_DECISION_LABELS[r.founderDecision.kind] ?? r.founderDecision.kind, decision: r.founderDecision.decision, supportingReference: r.founderDecision.supportingReference, decidedBy: r.founderDecision.decidedBy, decidedOn: iso(r.founderDecision.decidedAt) }
          : null,
      }));
    return {
      ref,
      name: row.name,
      category: row.category,
      governs: row.governs,
      summary: row.summary,
      configuration: row.configuration.map((c) => ({ label: c.label, value: c.value })),
      status: row.status,
      statusLabel: OUTCOME_LABELS[row.status] ?? row.status,
      valuesState: row.valuesCheck.state,
      valuesStateLabel: VALUES_STATE_LABELS[row.valuesCheck.state] ?? row.valuesCheck.state,
      approvedValues: valuesInWords(ref, row.approvedValues),
      differences: row.valuesCheck.differences.map((d) => ({ label: d.label, where: d.where, approved: d.approved, actual: d.actual })),
      reviews,
      questions: [...ADVISER_QUESTIONS[ref]],
    };
  });
  return {
    generatedOn: iso(new Date()),
    generatedBy: ctx.name,
    company: { name: org.name },
    production: facts.isProduction,
    registerKept: reg.owner.sameCompany ? "the company itself" : "its bureau",
    policies,
    // who asked, what, and the result: never the reason typed
    activations: activations.map((a) => ({
      kind: ACTIVATION_LABELS[a.kind as ActivationKind]?.title ?? a.kind,
      status: ACTIVATION_STATUS_LABELS[a.status] ?? a.status,
      requestedBy: a.requestedBy,
      requestedOn: iso(a.requestedAt),
      decidedBy: a.decidedBy,
      decidedOn: dateOf(a.decidedAt),
    })),
    findings: [...findings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([policyRef, f]) => ({ policyRef, open: f.open, byFollowUp: f.byFollowUp })),
    statement: PACK_STATEMENT,
  };
}

export type PackFormat = "pdf" | "xlsx";
const CONTENT_TYPES: Record<PackFormat, string> = { pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };

/** The pack as a file. Every download is audited: who, the format and counts, never the content. */
export async function adviserPackFile(ctx: Ctx, format: PackFormat): Promise<{ bytes: Uint8Array; fileName: string; contentType: string }> {
  assertCan(ctx, "policy.pack.generate");
  if (format !== "pdf" && format !== "xlsx") throw new BusinessError("Choose the format: pdf or xlsx.");
  const pack = await adviserPackData(ctx);
  const bytes = format === "pdf" ? await adviserPackPdf(pack) : await adviserPackWorkbook(pack);
  await logAudit(ctx, { action: "ADVISER_PACK_DOWNLOADED", entity: "Organization", entityId: ctx.orgId, newValue: { format, policies: pack.policies.length, reviews: pack.policies.reduce((n, p) => n + p.reviews.length, 0) } });
  return { bytes, fileName: `legal-adviser-pack-${pack.generatedOn}.${format}`, contentType: CONTENT_TYPES[format] };
}
