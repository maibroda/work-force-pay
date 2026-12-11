import { addWorkingDays } from "@/lib/payroll-calendar";

/**
 * Payroll governance step 3b: the sole-operator exception, as pure rules.
 *
 * A company with EXACTLY ONE person who can run payroll cannot get a second person to approve it. Its Tenant Owner (who is that one person) may ask for approval authority over
 * ONE payroll run, acknowledging it and giving a reason. The system checks the conditions below when the exception is asked for AND again at the moment of approval. The approved
 * payroll is flagged, and an independent review must follow within five working days (weekends skipped; public holidays are not taken out).
 */
export const REVIEW_WORKING_DAYS = 5;

export type SoleOperatorFacts = {
  ownerStatus: "NONE" | "OK" | "NEEDS_REASSIGNING";
  /** How many active people can run, review, approve, lock or pay a payroll (src/lib/payroll/small-company.ts). */
  controlUserCount: number;
  requesterIsOwner: boolean;
  /** The one person who can run payroll is the Tenant Owner. */
  soleUserIsOwner: boolean;
};

/** Everything that stops the exception, in plain words. Empty means it may be granted. */
export function soleOperatorProblems(f: SoleOperatorFacts): string[] {
  const out: string[] = [];
  if (f.ownerStatus === "NONE") out.push("The company has no Tenant Owner designated.");
  if (f.ownerStatus === "NEEDS_REASSIGNING") out.push("The Tenant Owner no longer has access and needs reassigning.");
  if (f.controlUserCount === 0) out.push("Nobody can run payroll in this company.");
  if (f.controlUserCount > 1) out.push("More than one person can run payroll, so the exception does not apply: someone else must approve it.");
  if (!f.requesterIsOwner) out.push("Only the Tenant Owner can ask for the exception.");
  if (f.controlUserCount === 1 && f.ownerStatus === "OK" && !f.soleUserIsOwner) out.push("The Tenant Owner is not the one person who can run payroll.");
  return out;
}

/** The last day for the independent review: five working days after the approval. */
export const reviewDueDate = (approvedOn: string): string => addWorkingDays(approvedOn, REVIEW_WORKING_DAYS);

export type ReviewState = "COMPLETED" | "OUTSTANDING" | "OVERDUE";
export function reviewState(dueOn: string, completed: boolean, today: string): ReviewState {
  if (completed) return "COMPLETED";
  return today > dueOn ? "OVERDUE" : "OUTSTANDING";
}
