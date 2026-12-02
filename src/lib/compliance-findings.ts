/**
 * Legal governance, PIECE G4 (docs/plans/legal-governance-g4-explain-back.md; the founder's choices of 2026-12-03): compliance findings in a payroll. A finding that says a policy holds a payroll back now carries the POLICY it is about, a plain "what to do" line,
 * an OWNER and a FOLLOW-UP status, and keeps the owner and the status when the payroll is calculated again. Pure: no database, no framework.
 *
 * The follow-up status is for TRACKING ONLY. It never clears a finding and never unblocks a payroll: only the gate opening (the review recorded as approved, with matching values) or the setting being put back clears it, at the next calculation.
 * Nothing here gives a legal view: the "what to do" line says which record to make or which setting to look at, never what the law requires.
 */
import type { PolicyRef } from "./policy-register";
import type { ValuesState } from "./policy-values";

export const FOLLOW_UPS = ["OPEN", "IN_PROGRESS", "WAITING_FOR_ADVICE", "ACTION_TAKEN"] as const;
export type FollowUp = (typeof FOLLOW_UPS)[number];

export const FOLLOW_UP_LABELS: Record<FollowUp, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  WAITING_FOR_ADVICE: "Waiting for the adviser's advice",
  ACTION_TAKEN: "Action taken, waiting for the next calculation",
};

const MAX_NOTE = 500;

/** The plain-language problems with a follow-up update, empty when it is fine. The status must be one of the four; the note is optional and short. */
export function validateFollowUpUpdate(i: { followUp: string; note?: string | null }): string[] {
  const out: string[] = [];
  if (!(FOLLOW_UPS as readonly string[]).includes(i.followUp)) out.push("Choose the follow-up status.");
  if ((i.note ?? "").trim().length > MAX_NOTE) out.push(`The note can be at most ${MAX_NOTE} characters.`);
  return out;
}

/** What the payroll team should do about a policy that holds a payroll back: which record to make, or which setting to look at. Never a legal view. */
export function recommendedAction(b: { ref: PolicyRef | string; name: string; status: string; values?: ValuesState | string }): string {
  const what = `${b.ref} ${b.name}`;
  switch (b.status) {
    case "OUTSTANDING":
      return `Ask the adviser for the legal review of ${what} and have it recorded by someone the founder has granted the right (Compliance, Payroll policy register). Until then, take it out of this payroll: switch the setting off and calculate again.`;
    case "CONFLICT":
      return `The adviser found a conflict in ${what}: the founder records a decision (Compliance, Payroll policy register), and a later review must approve the policy before this payroll can go on.`;
    case "APPROVED_AS_BUILT":
      return b.values === "MISSING"
        ? `The review of ${what} was recorded without the approved values: record a new review with the approved values (Compliance, Payroll policy register).`
        : `A setting of ${what} no longer matches the values the review approved: put it back to the approved value, or ask the adviser to review the new value and have that review recorded (Compliance, Payroll policy register).`;
    case "APPROVED_WITH_AMENDMENTS":
      if (b.values === "DIFFERENT") return `${what} was approved with amendments: bring the settings to the amended values shown, then calculate again.`;
      if (b.values === "MISSING") return `${what} was approved with amendments but the review has no values: record a new review with the amended values (Compliance, Payroll policy register).`;
      return `${what} was approved with amendments that no setting can carry: this needs its own plan, so tell the founder.`;
    default:
      return `Look at ${what} in the Compliance register.`;
  }
}

/** The owner and the follow-up of a finding, as kept on it. */
export interface CarriedFollowUp {
  policyRef: string | null;
  assignedTo: string | null;
  assignedToUserId: string | null;
  assignedAt: Date | null;
  followUp: FollowUp | null;
  followUpNote: string | null;
  followUpBy: string | null;
  followUpByUserId: string | null;
  followUpAt: Date | null;
}

const NONE: Omit<CarriedFollowUp, "policyRef" | "followUp"> = { assignedTo: null, assignedToUserId: null, assignedAt: null, followUpNote: null, followUpBy: null, followUpByUserId: null, followUpAt: null };
const stamp = (c: CarriedFollowUp) => (c.followUpAt ?? c.assignedAt)?.getTime() ?? 0;

/**
 * A payroll deletes and recreates its findings every time it is calculated. This gives each NEW policy finding the owner and follow-up the earlier finding for the SAME policy had (the most recently updated, if there were several), starts a policy finding
 * with no history as OPEN, and leaves a finding that is not about a policy (no policy reference) without any follow-up. It changes nothing else about the finding.
 */
export function carryOverFollowUp<T extends { policyRef?: string | null }>(next: T[], previous: CarriedFollowUp[]): Array<T & CarriedFollowUp> {
  return next.map((item) => {
    const ref = item.policyRef ?? null;
    if (!ref) return { ...item, policyRef: null, ...NONE, followUp: null };
    const before = previous.filter((p) => p.policyRef === ref).sort((a, b) => stamp(b) - stamp(a))[0];
    if (!before) return { ...item, policyRef: ref, ...NONE, followUp: "OPEN" as const };
    return { ...item, policyRef: ref, assignedTo: before.assignedTo, assignedToUserId: before.assignedToUserId, assignedAt: before.assignedAt, followUp: before.followUp ?? "OPEN", followUpNote: before.followUpNote, followUpBy: before.followUpBy, followUpByUserId: before.followUpByUserId, followUpAt: before.followUpAt };
  });
}
