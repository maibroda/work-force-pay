"use server";
import { actFor } from "./_run";
import * as pr from "@/server/services/policy-register";
import { POLICY_VALUE_FIELDS } from "@/lib/policy-values";
import type { PolicyRef } from "@/lib/policy-register";
const act = actFor("policy-register.ts");

const PATHS = ["/compliance", "/compliance/policies", "/compliance/access"];
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** A person the founder has granted the right records the adviser's review, from the written advice, with evidence. The software never fills it in. */
export async function recordPolicyReviewAction(ref: string, v: Record<string, unknown>) {
  return act(
    "policy.view",
    async (ctx) => {
      const evidence = [{ title: text(v.evidenceTitle), reference: text(v.evidenceReference), description: text(v.evidenceDescription) }].filter((e) => e.title.trim() || e.reference.trim() || e.description.trim());
      // the approved values the form carries (pre-filled with what is configured); a conflict approved nothing, so they are not sent with one
      const fields = POLICY_VALUE_FIELDS[ref as PolicyRef] ?? [];
      const approvedValues = text(v.outcome) === "CONFLICT" || !fields.length ? undefined : Object.fromEntries(fields.map((f) => [f.key, f.kind === "bool" ? v[`value_${f.key}`] === true : v[`value_${f.key}`]]));
      await pr.recordPolicyReview(ctx, ref, {
        approvedValues,
        outcome: text(v.outcome) as never,
        reviewerName: text(v.reviewerName),
        reviewerFirm: text(v.reviewerFirm),
        reviewerCapacity: text(v.reviewerCapacity),
        submittedOn: text(v.submittedOn),
        reviewedOn: text(v.reviewedOn),
        approvedWording: text(v.approvedWording),
        requiredAmendments: text(v.requiredAmendments),
        evidence,
      });
      return { message: "The review is recorded. It does not change any setting." };
    },
    PATHS,
  );
}

/** The founder's decision on a conflict (not an approval of the policy). */
export async function recordFounderDecisionAction(reviewId: string, v: Record<string, unknown>) {
  return act(
    "policy.founder.decide",
    async (ctx) => {
      await pr.recordFounderDecision(ctx, reviewId, { kind: text(v.kind) as never, decision: text(v.decision), supportingReference: text(v.supportingReference) });
      return { message: "The founder's decision is recorded. The policy stays in conflict until a later review says otherwise." };
    },
    PATHS,
  );
}

export async function grantPolicyCapabilityAction(v: Record<string, unknown>) {
  return act(
    "policy.grants.manage",
    async (ctx) => {
      const capability = text(v.capability) === "APPROVE_ACTIVATION" ? "APPROVE_ACTIVATION" : "RECORD_REVIEW";
      await pr.grantPolicyCapability(ctx, text(v.userId), { capability, reason: text(v.reason), endsOn: text(v.endsOn) || null });
      return { message: capability === "APPROVE_ACTIVATION" ? "The right to approve an activation is granted." : "The right to record a legal review is granted." };
    },
    PATHS,
  );
}

export async function revokePolicyCapabilityAction(grantId: string) {
  return act(
    "policy.grants.manage",
    async (ctx) => {
      await pr.revokePolicyCapability(ctx, grantId);
      return { message: "The right is revoked." };
    },
    PATHS,
  );
}
