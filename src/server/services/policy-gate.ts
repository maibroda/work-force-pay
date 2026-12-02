/**
 * Legal governance, PIECE G2 (docs/plans/legal-governance-g2-explain-back.md): the activation gate's reading side. It says whether a company is a production company, what the legal reviews of its policies stand at (the bureau's register for a bureau's client),
 * whether a switch may be turned on, and what a payroll does when a switch is on without the approval it should have had.
 *
 * It never writes a review and never changes a setting. It is imported by the two switches (hourly pay and the recovery) and by the payroll, so it must not import them back: it reads the settings it needs straight from the database.
 */
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { activationFindings, ACTIVATION_LABELS, assessGate, isProductionCompany, type ActivationKind, type GateResult, type PolicyFinding, type PolicyStatuses, type ReviewStatus } from "@/lib/policy-activation";
import { POLICY_REFS } from "@/lib/policy-register";
import { BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { ensurePolicyRegister, policyOwnerOrgId } from "./policy-register";

type Client = Tx | typeof db;

export interface ProductionFacts {
  isProduction: boolean;
  /** A super administrator marked the company as production. */
  flagged: boolean;
  /** A client of a bureau whose engagement is ACTIVE (the existing definition). */
  bureauClientActive: boolean;
}

export async function productionFacts(orgId: string, client: Client = db): Promise<ProductionFacts> {
  const org = await client.organization.findUnique({ where: { id: orgId }, select: { isProduction: true, bureauOrganizationId: true, engagement: { select: { status: true } } } });
  if (!org) return { isProduction: false, flagged: false, bureauClientActive: false };
  const bureauClientActive = Boolean(org.bureauOrganizationId) && org.engagement?.status === "ACTIVE";
  return { isProduction: isProductionCompany({ isProduction: org.isProduction, bureauOrganizationId: org.bureauOrganizationId, engagementStatus: org.engagement?.status ?? null }), flagged: org.isProduction, bureauClientActive };
}

export async function isProductionOrg(orgId: string, client: Client = db): Promise<boolean> {
  return (await productionFacts(orgId, client)).isProduction;
}

/** The latest review status of each policy in the register this company's policies are reviewed in (the bureau's, for a bureau's client). A policy with no record counts as OUTSTANDING. Makes the register's seven policies if they are not there yet. */
export async function policyStatuses(orgId: string, client: Client = db): Promise<PolicyStatuses> {
  const owner = await policyOwnerOrgId(orgId, client);
  await ensurePolicyRegister(owner);
  const rows = await client.payrollPolicy.findMany({ where: { organizationId: owner }, select: { ref: true, reviews: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { outcome: true } } } });
  const out: PolicyStatuses = {};
  for (const ref of POLICY_REFS) out[ref] = (rows.find((r) => r.ref === ref)?.reviews[0]?.outcome ?? "OUTSTANDING") as ReviewStatus;
  return out;
}

export async function gateFor(orgId: string, kind: ActivationKind, client: Client = db): Promise<{ gate: GateResult; statuses: PolicyStatuses }> {
  const statuses = await policyStatuses(orgId, client);
  return { gate: assessGate(kind, statuses), statuses };
}

/** Whether each guarded switch is on for the company, read straight from the settings. */
export async function switchesOn(orgId: string, client: Client = db): Promise<{ hourlyOn: boolean; recoveryOn: boolean }> {
  const row = await client.hourlyPaySetting.findUnique({ where: { organizationId: orgId }, select: { enabled: true, holidayRecoveryEnabled: true } });
  return { hourlyOn: row?.enabled ?? false, recoveryOn: row?.holidayRecoveryEnabled ?? false };
}

/** Called by the two switches before they are turned ON: a production company has to go through an activation request that a second person approves. Turning a switch off is never stopped. */
export async function refuseDirectSwitchOn(orgId: string, kind: ActivationKind, client: Client = db): Promise<void> {
  if (!(await isProductionOrg(orgId, client))) return;
  throw new BusinessError(`${ACTIVATION_LABELS[kind].title} can't be done directly in a production company. Ask for it as an activation request (Compliance, Activation): it needs the legal reviews recorded as approved as built and a second person, granted the right, to approve it. Switching it off is always allowed.`);
}

/** What a payroll of this company says about a switch that is on without an approved review: empty for a company that is not production. */
export async function payrollPolicyFindings(orgId: string, client: Client = db): Promise<PolicyFinding[]> {
  const production = await isProductionOrg(orgId, client);
  if (!production) return [];
  const { hourlyOn, recoveryOn } = await switchesOn(orgId, client);
  if (!hourlyOn && !recoveryOn) return [];
  return activationFindings({ production, hourlyOn, recoveryOn, statuses: await policyStatuses(orgId, client) });
}

export type PolicyGateStep = "submit" | "approve" | "lock" | "supplementary";

const STEP_TEXT: Record<PolicyGateStep, string> = {
  submit: "This payroll can't be submitted for approval",
  approve: "This payroll can't be approved",
  lock: "This payroll can't be locked",
  supplementary: "A supplementary payroll can't be created",
};

/**
 * Stops the step when a production company has a guarded switch ON without its legal reviews recorded as approved as built. There is no override: record the approving review, or switch the setting off. Call it BEFORE opening a transaction, so the audit
 * entry for the block is kept. Every block is written to the audit log (the step and the policies, ids only).
 */
export async function enforcePolicyGate(ctx: Ctx, step: PolicyGateStep): Promise<void> {
  const findings = await payrollPolicyFindings(ctx.orgId);
  if (!findings.length) return;
  const refs = [...new Set(findings.flatMap((f) => f.message.match(/\bP[1-7]\b/g) ?? []))];
  await logAudit(ctx, { action: "PAYROLL_BLOCKED_UNAPPROVED_POLICY", entity: "Organization", entityId: ctx.orgId, newValue: { step, onDate: iso(new Date()), policies: refs } });
  throw new BusinessError(`${STEP_TEXT[step]} because a legal review is not recorded as approved. ${findings.map((f) => f.message).join(" ")}`);
}
