/**
 * Legal governance, PIECE G2 (docs/plans/legal-governance-g2-explain-back.md; the founder's choices of 2026-12-02 and 2026-12-03): the activation gate. Pure: no database, no framework.
 *
 * In a PRODUCTION company two switches are guarded: switching hourly pay ON needs the legal reviews of P1 to P5, and switching the recovery of overpaid holiday pay ON needs the review of P6. A policy opens the gate ONLY when its latest review is
 * APPROVED_AS_BUILT. "Approved with amendments" does not open it yet (the approved values are entered in piece G3, and until the gate can compare them with what is configured it cannot tell an amended policy from an unamended one), a conflict
 * does not open it (the founder's decision on a conflict is not an approval), and an outstanding review does not open it. Nothing here says that a policy is legally approved: it reads the status the adviser's review was recorded with.
 */
import { POLICY_DEFINITIONS, type PolicyRef } from "./policy-register";

export const ACTIVATION_KINDS = ["HOURLY_PAY_ON", "HOLIDAY_RECOVERY_ON"] as const;
export type ActivationKind = (typeof ACTIVATION_KINDS)[number];

export const ACTIVATION_LABELS: Record<ActivationKind, { title: string; subject: string; what: string }> = {
  HOURLY_PAY_ON: { title: "Switch hourly pay on", subject: "Hourly pay", what: "Pay by the hour, with leave pay, paid sick days and paid public holidays, for this company." },
  HOLIDAY_RECOVERY_ON: { title: "Switch the recovery of overpaid holiday pay on", subject: "The recovery of overpaid holiday pay", what: "A regular payroll takes an overpayment of holiday pay back from later pay, within the cap on deductions." },
};

/** The policies whose reviews must be APPROVED_AS_BUILT before the switch may be turned on in a production company. */
export const REQUIRED_POLICIES: Record<ActivationKind, readonly PolicyRef[]> = {
  HOURLY_PAY_ON: ["P1", "P2", "P3", "P4", "P5"],
  HOLIDAY_RECOVERY_ON: ["P6"],
};

export type ReviewStatus = "OUTSTANDING" | "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" | "CONFLICT";
export type PolicyStatuses = Partial<Record<PolicyRef, ReviewStatus>>;

/** Why a status does not open the gate, in words for the screen and the refusal; null when it does. */
export function blockReason(status: ReviewStatus): string | null {
  switch (status) {
    case "APPROVED_AS_BUILT":
      return null;
    case "OUTSTANDING":
      return "the legal review has not been recorded yet";
    case "CONFLICT":
      return "the adviser found a conflict (the founder's decision on it is not an approval: a later review must approve the policy)";
    case "APPROVED_WITH_AMENDMENTS":
      return "it was approved with amendments, and the approved values can only be entered and compared in piece G3 of the legal governance plan, so it does not open the gate yet";
  }
}

export interface GateBlocker {
  ref: PolicyRef;
  name: string;
  status: ReviewStatus;
  reason: string;
}

export interface GateResult {
  open: boolean;
  required: readonly PolicyRef[];
  blockers: GateBlocker[];
}

const nameOf = (ref: PolicyRef) => POLICY_DEFINITIONS.find((p) => p.ref === ref)?.name ?? ref;

/** Whether the gate for a switch is open, given the latest review status of each policy. A policy with no status at all counts as OUTSTANDING. */
export function assessGate(kind: ActivationKind, statuses: PolicyStatuses): GateResult {
  const required = REQUIRED_POLICIES[kind];
  const blockers: GateBlocker[] = [];
  for (const ref of required) {
    const status = statuses[ref] ?? "OUTSTANDING";
    const reason = blockReason(status);
    if (reason) blockers.push({ ref, name: nameOf(ref), status, reason });
  }
  return { open: blockers.length === 0, required, blockers };
}

/** The gate as it stood, kept on an activation record: each required policy, its status, and whether it opened the gate. Ids and statuses only. */
export function gateSnapshot(kind: ActivationKind, statuses: PolicyStatuses): Array<{ ref: PolicyRef; status: ReviewStatus; open: boolean }> {
  return REQUIRED_POLICIES[kind].map((ref) => {
    const status = statuses[ref] ?? "OUTSTANDING";
    return { ref, status, open: blockReason(status) === null };
  });
}

/** The refusal's text: which policies hold the switch back and why. */
export function blockersText(blockers: readonly GateBlocker[]): string {
  return blockers.map((b) => `${b.ref} ${b.name}: ${b.reason}.`).join(" ");
}

/** A production company: a bureau's client whose engagement is ACTIVE (the existing definition, the one the statutory rule gate uses), or a company a super administrator has marked as production. A demonstration company is not made production by anything here. */
export function isProductionCompany(o: { isProduction: boolean; bureauOrganizationId: string | null; engagementStatus: string | null }): boolean {
  return o.isProduction || (Boolean(o.bureauOrganizationId) && o.engagementStatus === "ACTIVE");
}

export const MIN_REASON = 3;
export function reasonProblem(reason: string | null | undefined, what: string): string | null {
  return (reason ?? "").trim().length < MIN_REASON ? `Give a reason for ${what}.` : null;
}

export interface PolicyFinding {
  code: "POLICY_NOT_APPROVED";
  severity: "CRITICAL";
  category: "COMPLIANCE";
  message: string;
}

/**
 * What a payroll of a PRODUCTION company says when it PAYS under a policy that is not approved as built (defence in depth: a company that was switched on before this gate existed, or whose review was replaced by a conflict afterwards).
 * It looks at what THIS payroll actually uses, not only at the switches: a payroll that pays no hourly pay and takes no recovery (a regular payroll of monthly staff, or a supplementary payroll for a name or a salary that was left out of a closed
 * month) is never held back by the legal reviews of those policies. It changes nothing in the company's settings or in anyone's pay. A payroll that does use one is also REFUSED at submit, approve and lock while this stands (no override:
 * record the approving review, or take the hourly pay out of it by switching the setting off).
 */
export function activationFindings(o: { production: boolean; hourlyInUse: boolean; recoveryInUse: boolean; statuses: PolicyStatuses }): PolicyFinding[] {
  if (!o.production) return [];
  const out: PolicyFinding[] = [];
  const add = (kind: ActivationKind, inUse: boolean) => {
    if (!inUse) return;
    const g = assessGate(kind, o.statuses);
    if (g.open) return;
    out.push({
      code: "POLICY_NOT_APPROVED",
      severity: "CRITICAL",
      category: "COMPLIANCE",
      message: `This payroll uses ${ACTIVATION_LABELS[kind].subject.toLowerCase()}, but its legal review is not recorded as approved as built. ${blockersText(g.blockers)} This payroll cannot be submitted, approved or locked until the review is recorded (Compliance, Payroll policy register) or the setting is switched off and the payroll calculated again. No setting or pay figure has been changed.`,
    });
  };
  add("HOURLY_PAY_ON", o.hourlyInUse);
  add("HOLIDAY_RECOVERY_ON", o.recoveryInUse);
  return out;
}
