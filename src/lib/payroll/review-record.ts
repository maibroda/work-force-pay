/**
 * Pure rules for the payroll review record (payroll controls phase 2, piece P4; requirement 4c of docs/plans/payroll-controls-phase2-plan.md). No database here.
 *
 * Every review of a payroll writes one record: who reviewed it, when, the outcome, the reviewer's comments, and the findings that were still open at that moment. The record is
 * evidence, so it keeps ids and codes only (never the finding's message or the employee it was about), and it is never changed or removed.
 */

/** PASSED: the reviewer passed the payroll on to approval. RETURNED: a reviewer took their review back and sent the payroll back to its preparer. */
export const REVIEW_OUTCOMES = ["PASSED", "RETURNED"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

/** The longest note a reviewer may write (the database holds the same limit). */
export const MAX_REVIEW_COMMENT = 2000;

/**
 * What is wrong with the reviewer's note, or null.
 *  - A return must say why.
 *  - A pass may have no note, UNLESS findings are still open at the review (founder decision, 2026-12-13): then the note must say why they remain open and what actions or risks are
 *    outstanding. This is a validation rule only: a note never resolves, closes or overrides a finding, which keep their own status and audit trail.
 */
export function reviewCommentProblem(outcome: ReviewOutcome, comments: string | undefined | null, openFindings = 0): string | null {
  const text = (comments ?? "").trim();
  if (outcome === "RETURNED" && !text) return "Give the reason for returning the payroll.";
  if (outcome === "PASSED" && openFindings > 0 && !text)
    return `${openFindings === 1 ? "1 finding is" : `${openFindings} findings are`} still open at review. Write a note saying why ${openFindings === 1 ? "it remains" : "they remain"} open and what actions or risks are outstanding.`;
  if (text.length > MAX_REVIEW_COMMENT) return `The review note is too long: at most ${MAX_REVIEW_COMMENT} characters.`;
  return null;
}

export type FindingFacts = { id: string; category: string; severity: string; code: string; resolved: boolean; overridden: boolean };
export type RecordedFinding = { issueId: string; category: string; severity: string; code: string };

const SEVERITY_ORDER: Record<string, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };

/** The findings still open (neither resolved nor overridden), most serious first, as ids and codes only. */
export function summariseFindings(issues: Array<FindingFacts & Record<string, unknown>>): RecordedFinding[] {
  return issues
    .filter((i) => !i.resolved && !i.overridden)
    .map((i, index) => ({ i, index }))
    .sort((a, b) => (SEVERITY_ORDER[a.i.severity] ?? 9) - (SEVERITY_ORDER[b.i.severity] ?? 9) || a.index - b.index)
    .map(({ i }) => ({ issueId: i.id, category: i.category, severity: i.severity, code: i.code }));
}
