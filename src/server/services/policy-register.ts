/**
 * Legal governance, PIECE G1 (docs/plans/legal-governance-plan.md; the founder's choices of 2026-12-02): the register of the seven payroll policies P1 to P7, the review record, the founder's decision on a conflict, and who may record a review.
 *
 * THIS PIECE RECORDS AND DISPLAYS. It does not stop any setting being switched on (the activation gate is piece G2), and nothing here makes a policy legally approved: a review is entered by a person the founder has granted the right, from the
 * adviser's written advice and with evidence, and the software never writes a reviewer, a date, an outcome or a wording of its own. Every policy starts OUTSTANDING. A review is never edited: a new review is a new row, the earlier ones stay as the
 * history, and a policy's status is its latest review. The founder's decision on a conflict is NOT an approval: the policy stays in conflict until a later review says otherwise.
 *
 * The register belongs to one company: the bureau for a bureau's client (the same pattern as the statutory rule library), otherwise the company itself. The audit log holds ids, the outcome and the dates, never the advice, the wording, the amendments,
 * the evidence or the founder's words.
 */
import type { Ctx } from "@/lib/auth/context";
import { d, iso, newestStartFirst } from "@/lib/dates";
import { POLICY_DEFINITIONS, POLICY_REFS, validateReview, type PolicyRef, type ReviewInput } from "@/lib/policy-register";
import { POLICY_VALUE_FIELDS, validateApprovedValues, type ApprovedValues } from "@/lib/policy-values";
import { DEFAULT_SICK_DAYS_PER_YEAR } from "@/lib/sick-leave";
import type { Prisma } from "@prisma/client";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { configuredValuesFor, valuesChecksFor } from "./policy-values";

/** The company that owns the register this company's policies are reviewed in: its bureau, or itself. */
export async function policyOwnerOrgId(orgId: string, client: Tx | typeof db = db): Promise<string> {
  const org = await client.organization.findUnique({ where: { id: orgId }, select: { bureauOrganizationId: true } });
  return org?.bureauOrganizationId ?? orgId;
}

/** Makes the seven policies, each with its OUTSTANDING record, for the owning company. Safe to call again and again: it adds only what is missing. */
export async function ensurePolicyRegister(ownerOrgId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`policy-register:${ownerOrgId}`}))`;
    await tx.payrollPolicy.createMany({ data: POLICY_DEFINITIONS.map((p) => ({ organizationId: ownerOrgId, ref: p.ref, name: p.name, category: p.category })), skipDuplicates: true });
    const bare = await tx.payrollPolicy.findMany({ where: { organizationId: ownerOrgId, reviews: { none: {} } }, select: { id: true } });
    if (bare.length) await tx.policyReview.createMany({ data: bare.map((p) => ({ organizationId: ownerOrgId, policyId: p.id, outcome: "OUTSTANDING" as const })) });
  });
}

const definitionOf = (ref: string) => POLICY_DEFINITIONS.find((p) => p.ref === ref);
const today = () => iso(new Date());

// ─────────────── who may record a review ───────────────

export type PolicyCapabilityName = "RECORD_REVIEW" | "APPROVE_ACTIVATION";

/** Whether this person holds an active grant of the right (not revoked, not ended). The founder grants it to named people; no role carries it. */
export async function hasPolicyGrant(ctx: Ctx, capability: PolicyCapabilityName): Promise<boolean> {
  const owner = await policyOwnerOrgId(ctx.orgId);
  const grant = await db.userPolicyGrant.findFirst({
    where: { organizationId: owner, userId: ctx.userId, capability, revokedAt: null, OR: [{ endsOn: null }, { endsOn: { gte: d(today()) } }] },
    select: { id: true },
  });
  return Boolean(grant);
}

/** Whether this person holds an active grant to record a review (not revoked, not ended). */
export const canRecordPolicyReview = (ctx: Ctx) => hasPolicyGrant(ctx, "RECORD_REVIEW");

/** Whether this person holds an active grant to approve or decline an activation request (piece G2). */
export const canApproveActivation = (ctx: Ctx) => hasPolicyGrant(ctx, "APPROVE_ACTIVATION");

export async function listPolicyGrants(ctx: Ctx) {
  assertCan(ctx, "policy.grants.manage");
  const owner = await policyOwnerOrgId(ctx.orgId);
  return db.userPolicyGrant.findMany({ where: { organizationId: owner }, include: { user: { select: { name: true, email: true, role: true, external: true } } }, orderBy: [{ grantedAt: "desc" }, { id: "asc" }] });
}

/** The founder grants a named, active user of the owning company the right to record a review (or to approve an activation), with a reason and (optionally) a last day. */
export async function grantPolicyCapability(ctx: Ctx, userId: string, input: { capability: PolicyCapabilityName; reason: string; endsOn?: string | null }) {
  assertCan(ctx, "policy.grants.manage");
  if (input.capability !== "RECORD_REVIEW" && input.capability !== "APPROVE_ACTIVATION") throw new BusinessError("Choose which right to grant.");
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) throw new BusinessError("Give a reason for granting this right.");
  if (input.endsOn && (!/^\d{4}-\d{2}-\d{2}$/.test(input.endsOn) || input.endsOn < today())) throw new BusinessError("The last day must be a date today or later (YYYY-MM-DD).");
  const owner = await policyOwnerOrgId(ctx.orgId);
  return db.$transaction(async (tx) => {
    const user = await tx.user.findFirst({ where: { id: userId, organizationId: owner, active: true }, select: { id: true } });
    if (!user) throw new BusinessError("That user was not found among the active users of the company that owns the register.");
    const row = await tx.userPolicyGrant.create({ data: { organizationId: owner, userId, capability: input.capability, reason, grantedByUserId: ctx.userId, grantedBy: ctx.name, endsOn: input.endsOn ? d(input.endsOn) : null } });
    await logAudit(ctx, { action: "POLICY_GRANT_ADDED", entity: "UserPolicyGrant", entityId: row.id, newValue: { userId, capability: input.capability, endsOn: input.endsOn ?? null } }, tx);
    return row;
  });
}

export async function revokePolicyCapability(ctx: Ctx, grantId: string, reason?: string) {
  assertCan(ctx, "policy.grants.manage");
  const owner = await policyOwnerOrgId(ctx.orgId);
  return db.$transaction(async (tx) => {
    const grant = await tx.userPolicyGrant.findFirst({ where: { id: grantId, organizationId: owner } });
    if (!grant) throw new BusinessError("That grant was not found.");
    if (grant.revokedAt) throw new BusinessError("That grant is already revoked.");
    const row = await tx.userPolicyGrant.update({ where: { id: grantId }, data: { revokedAt: new Date(), revokedByUserId: ctx.userId, revokedBy: ctx.name } });
    await logAudit(ctx, { action: "POLICY_GRANT_REVOKED", entity: "UserPolicyGrant", entityId: grantId, newValue: { userId: grant.userId, capability: grant.capability } }, tx);
    void reason; // kept off the audit log; the revoker is on the record
    return row;
  });
}

// ─────────────── the register ───────────────

/** What each policy is configured as in the company in context, in words. Configuration is NEVER an approval: this only shows what is set. */
async function configurationOf(orgId: string) {
  const [leave, rule, hourly] = await Promise.all([
    db.leavePolicy.findUnique({ where: { organizationId: orgId } }),
    db.payrollRule.findFirst({ where: { organizationId: orgId, effectiveTo: null }, orderBy: newestStartFirst() }),
    db.hourlyPaySetting.findUnique({ where: { organizationId: orgId } }),
  ]);
  const leaveLine = (label: string, value: string) => ({ label, value: leave ? value : `${value} (no leave policy saved yet: the default applies)` });
  const sickDays = leave?.sickDaysPerYear ?? DEFAULT_SICK_DAYS_PER_YEAR;
  const wait = leave?.eligibilityMonths ?? 12;
  const rv = rule?.version ?? "no payroll rule in force";
  const days = rule ? [rule.hourlyAverageWeekday && "weekday", rule.hourlyAverageWeekend && "weekend", rule.hourlyAverageHoliday && "public holiday"].filter(Boolean).join(", ") || "none" : "-";
  const lines: Record<PolicyRef, Array<{ label: string; value: string }>> = {
    P1: [leaveLine("Paid sick days a year", String(sickDays)), { label: "Leave policy last changed", value: leave ? iso(leave.updatedAt) : "-" }],
    P2: [
      { label: "Leave pay percentage", value: rule ? `${Number(rule.hourlyLeavePct)}% (payroll rule ${rv})` : "-" },
      { label: "Leave pay basis", value: rule ? (rule.hourlyLeaveBasis === "BASIC" ? "the Basic part of the pay" : "all pay for hours worked") : "-" },
    ],
    P3: [
      { label: "Averaging method", value: rule ? (rule.hourlyAverageBasis === "GROSS_EARNINGS" ? "average daily gross earnings" : "average hours x the weekday rate") : "-" },
      { label: "Months averaged", value: rule ? String(rule.hourlyAverageMonths) : "-" },
      { label: "Kinds of day that count", value: days },
    ],
    P4: [leaveLine("Months of service before the entitlements", String(wait))],
    P5: [{ label: "Treatment", value: "as built: leave, sick, holiday and supplementary pay are part of gross (see Pay setup, Statutory rules)" }],
    P6: [
      { label: "Recovery of overpaid holiday pay", value: hourly?.holidayRecoveryEnabled ? "ON" : "OFF" },
      { label: "Cap on deductions", value: rule ? `${Number(rule.maxDeductionPctOfGross)}% of earnings (payroll rule ${rv})` : "-" },
    ],
    P7: [{ label: "Handling", value: "as built: restricted document store, supervisors excluded, access audited, audit log holds ids and numbers only" }],
  };
  return lines;
}

const latestFirst = { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }] };

/** The values an approving review recorded; null for a review that approved nothing (outstanding, a conflict) or recorded no values. */
export function approvedValuesOf(review: { outcome: string; approvedValues: unknown } | undefined | null): ApprovedValues | null {
  if (!review || (review.outcome !== "APPROVED_AS_BUILT" && review.outcome !== "APPROVED_WITH_AMENDMENTS")) return null;
  const v = review.approvedValues;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as ApprovedValues) : null;
}

export async function listPolicyRegister(ctx: Ctx) {
  assertCan(ctx, "policy.view");
  const owner = await policyOwnerOrgId(ctx.orgId);
  await ensurePolicyRegister(owner);
  const [policies, config, org] = await Promise.all([
    db.payrollPolicy.findMany({ where: { organizationId: owner }, include: { reviews: { ...latestFirst } } }),
    configurationOf(ctx.orgId),
    db.organization.findUnique({ where: { id: ctx.orgId }, select: { name: true } }),
  ]);
  // what each policy's latest review approved (only an approving review approves anything), compared with what this company has configured (piece G3)
  const approved: Partial<Record<PolicyRef, ApprovedValues | null>> = {};
  for (const ref of POLICY_REFS) approved[ref] = approvedValuesOf(policies.find((x) => x.ref === ref)?.reviews[0]);
  const checks = await valuesChecksFor(ctx.orgId, approved);
  const rows = POLICY_REFS.map((ref) => {
    const p = policies.find((x) => x.ref === ref)!;
    const def = definitionOf(ref)!;
    const latest = p.reviews[0] ?? null;
    return { id: p.id, ref, name: p.name, category: p.category, governs: def.governs, summary: def.summary, status: latest?.outcome ?? "OUTSTANDING", latestReview: latest, reviewCount: p.reviews.length, configuration: config[ref], approvedValues: approved[ref] ?? null, valuesCheck: checks[ref]! };
  });
  return { owner: { id: owner, sameCompany: owner === ctx.orgId }, company: { name: org?.name ?? "" }, policies: rows };
}

export async function getPolicy(ctx: Ctx, ref: string) {
  assertCan(ctx, "policy.view");
  const def = definitionOf(ref);
  if (!def) throw new BusinessError(`There is no policy ${ref}.`);
  const owner = await policyOwnerOrgId(ctx.orgId);
  await ensurePolicyRegister(owner);
  const [p, config] = await Promise.all([
    db.payrollPolicy.findFirst({ where: { organizationId: owner, ref }, include: { reviews: { ...latestFirst, include: { evidence: { orderBy: { createdAt: "asc" } }, founderDecision: true } } } }),
    configurationOf(ctx.orgId),
  ]);
  if (!p) throw new BusinessError(`There is no policy ${ref}.`);
  const approved = approvedValuesOf(p.reviews[0]);
  const [checks, suggested] = await Promise.all([valuesChecksFor(ctx.orgId, { [def.ref as PolicyRef]: approved }), configuredValuesFor(def.ref as PolicyRef, ctx.orgId)]);
  return {
    id: p.id,
    ref: def.ref,
    name: p.name,
    category: p.category,
    governs: def.governs,
    summary: def.summary,
    status: p.reviews[0]?.outcome ?? "OUTSTANDING",
    reviews: p.reviews,
    configuration: config[def.ref as PolicyRef],
    /** The settings this policy's review approves (none for P5 and P7), what the latest review approved, how it compares with this company's settings, and the values in force today for the recorder to confirm. */
    fields: POLICY_VALUE_FIELDS[def.ref as PolicyRef],
    approvedValues: approved,
    valuesCheck: checks[def.ref as PolicyRef]!,
    suggested,
  };
}

// ─────────────── recording a review ───────────────

/**
 * Records a review from the adviser's written advice, for a person who has been granted the right. A NEW record: nothing earlier is changed. The record must be complete (see validateReview) and carry evidence. It is audited with the policy, the outcome and
 * the dates, never the advice.
 */
export async function recordPolicyReview(ctx: Ctx, ref: string, input: ReviewInput) {
  assertCan(ctx, "policy.view");
  if (!(await canRecordPolicyReview(ctx))) throw new BusinessError("You have not been granted the right to record a legal review: the founder grants it to named people.");
  if (!definitionOf(ref)) throw new BusinessError(`There is no policy ${ref}.`);
  const checked = validateApprovedValues(ref as PolicyRef, input.outcome, input.approvedValues);
  const problems = [...validateReview(input, today()), ...checked.problems];
  if (problems.length) throw new BusinessError(problems.join(" "));
  const owner = await policyOwnerOrgId(ctx.orgId);
  await ensurePolicyRegister(owner);
  return db.$transaction(async (tx) => {
    const policy = await tx.payrollPolicy.findFirstOrThrow({ where: { organizationId: owner, ref } });
    const row = await tx.policyReview.create({
      data: {
        organizationId: owner,
        policyId: policy.id,
        outcome: input.outcome,
        reviewerName: input.reviewerName.trim(),
        reviewerFirm: input.reviewerFirm.trim(),
        reviewerCapacity: input.reviewerCapacity.trim(),
        submittedOn: d(input.submittedOn),
        reviewedOn: d(input.reviewedOn),
        approvedWording: input.approvedWording?.trim() || null,
        requiredAmendments: input.requiredAmendments?.trim() || null,
        approvedValues: (checked.values as Prisma.InputJsonValue | null) ?? undefined,
        enteredBy: ctx.name,
        enteredByUserId: ctx.userId,
        evidence: { create: input.evidence.map((e) => ({ organizationId: owner, title: e.title.trim(), reference: e.reference.trim(), description: e.description?.trim() || null, addedBy: ctx.name, addedByUserId: ctx.userId })) },
      },
    });
    await logAudit(ctx, { action: "POLICY_REVIEW_RECORDED", entity: "PolicyReview", entityId: row.id, newValue: { policy: ref, outcome: input.outcome, submittedOn: input.submittedOn, reviewedOn: input.reviewedOn, evidenceCount: input.evidence.length, hasApprovedValues: Boolean(checked.values) } }, tx);
    return row;
  });
}

/**
 * The founder's decision on a policy the adviser found in CONFLICT: amend the policy or accept a documented difference, with the supporting documentation. Only on the policy's latest review, only once. It is NOT an approval: the policy stays in conflict
 * until a later review says otherwise, and a founder's decision never labels an unlawful configuration compliant.
 */
export async function recordFounderDecision(ctx: Ctx, reviewId: string, input: { kind: "AMEND_POLICY" | "ACCEPT_DOCUMENTED_DIFFERENCE"; decision: string; supportingReference: string }) {
  assertCan(ctx, "policy.founder.decide");
  const owner = await policyOwnerOrgId(ctx.orgId);
  const decision = (input.decision ?? "").trim();
  const support = (input.supportingReference ?? "").trim();
  return db.$transaction(async (tx) => {
    const review = await tx.policyReview.findFirst({ where: { id: reviewId, organizationId: owner }, include: { policy: true, founderDecision: true } });
    if (!review) throw new BusinessError("That review was not found.");
    if (review.outcome !== "CONFLICT") throw new BusinessError("The founder decides only on a review whose outcome is a conflict.");
    const latest = await tx.policyReview.findFirst({ where: { policyId: review.policyId }, ...latestFirst, select: { id: true } });
    if (latest?.id !== review.id) throw new BusinessError("The founder decides only on the latest review of a policy: a later review has replaced this conflict.");
    if (review.founderDecision) throw new BusinessError("The founder has already recorded a decision on this conflict.");
    if (decision.length < 10) throw new BusinessError("Describe the founder's decision (at least a sentence).");
    if (support.length < 3) throw new BusinessError("Give the supporting documentation or reference for the decision.");
    const row = await tx.founderPolicyDecision.create({ data: { organizationId: owner, reviewId, kind: input.kind, decision, supportingReference: support, decidedBy: ctx.name, decidedByUserId: ctx.userId } });
    await logAudit(ctx, { action: "FOUNDER_DECISION_RECORDED", entity: "FounderPolicyDecision", entityId: row.id, newValue: { policy: review.policy.ref, reviewId, kind: input.kind } }, tx);
    return row;
  });
}
