/**
 * The Issue step (docs/plans/payroll-issue-step.md). Pure: no database, no framework.
 *
 * APPROVAL authorises a payroll. ISSUE releases its payslips and register to the employees and the client. They are two facts on the run, held by two different permissions
 * (`payroll.approve`, `payroll.issue`), each with its own audit entry. Issuing is not a status: the run's status order drives many reports, so a payroll stays APPROVED (or later)
 * and simply carries "issued at / by" once someone releases it.
 */
import { isRunFrom } from "../run-status";

/** The record the migration writes for a payroll that was already approved before the Issue step existed: employees could read those payslips under the old rule, so they stay readable. */
export const ISSUED_BEFORE_THE_STEP = "Issued on approval (before the Issue step existed)";

export type IssueFacts = { status: string; payslipsIssuedAt: Date | null; payslipsIssuedBy: string | null };

/** The payroll has been issued (by a person, or back-filled from before the step existed). */
export const isIssued = (r: Pick<IssueFacts, "payslipsIssuedAt">): boolean => r.payslipsIssuedAt !== null;

/** Employees, the client's downloads and the staff zip and email may use the payroll's payslips: approved or later, AND issued. */
export const isReleased = (r: IssueFacts): boolean => isRunFrom(r.status, "APPROVED") && isIssued(r);

/** Issued only by the migration's back-fill, never by a person. */
export const isBackFilledIssue = (r: Pick<IssueFacts, "payslipsIssuedAt" | "payslipsIssuedBy">): boolean => isIssued(r) && r.payslipsIssuedBy === ISSUED_BEFORE_THE_STEP;

/** Why a payroll cannot be issued right now, or null when it can. */
export function issueProblem(r: IssueFacts): string | null {
  if (r.status === "SUPERSEDED") return "This payroll was replaced by another, so its payslips cannot be issued.";
  if (!isRunFrom(r.status, "APPROVED")) return "Payslips can be issued once the payroll is approved.";
  return null;
}

/** Why an approved payroll cannot be sent back, or null when it can. A payroll a person has issued cannot be recalled: employees may already have read their payslips. */
export function sendBackProblem(r: IssueFacts): string | null {
  if (isIssued(r) && !isBackFilledIssue(r))
    return "The payslips of this payroll have been issued, so it cannot be sent back: employees may already have read them. Correct it with a supplementary payroll.";
  return null;
}

/** What to say when someone asks for payslips that exist but have not been released. */
export const NOT_ISSUED_MESSAGE = "This payroll is approved but its payslips have not been issued yet. A payroll officer issues them from the payroll page.";

export function issuedSentence(r: { payslipsIssuedBy: string | null; payslipsIssuedAt: Date | null }): string {
  if (!r.payslipsIssuedAt) return "Not issued.";
  const when = r.payslipsIssuedAt.toISOString().slice(0, 10);
  return r.payslipsIssuedBy === ISSUED_BEFORE_THE_STEP ? `Released on approval (before the Issue step existed), ${when}.` : `Issued by ${r.payslipsIssuedBy ?? "someone"} on ${when}.`;
}
