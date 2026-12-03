/**
 * HR analytics, PIECE A3 (the founder's choices of 2026-12-03): new-hire retention by start-month cohort. Pure: no database, no clock (days are plain "YYYY-MM-DD").
 *
 * Of the direct employees who started in a month (permanent, fixed-term, probation, casual; consultants and interns are left out and counted apart), how many were still employed 30, 60, 90, 180 and
 * 365 days after their start date. A person is gone ON their exit date, as in the Attrition report and the dashboard headcount. A cohort is measured at a mark only when the mark day of its LAST possible
 * starter (the last day of the start month) has passed, so a young cohort is never shown as if it had lost people it simply has not had time to lose. Someone whose status says they left but who has no
 * exit date has an UNKNOWN outcome: never counted as retained, never as left. A cohort of fewer than five hires shows its counts and no percentage; the overall row is always shown.
 */
import { addDays, d, iso } from "./dates";
import { GONE_STATUSES, monthBounds } from "./hr-metrics";
import { MIN_GROUP } from "./welfare";

export const RETENTION_MARKS = [30, 60, 90, 180, 365] as const;
export type RetentionMark = (typeof RETENTION_MARKS)[number];
/** A cohort smaller than this shows counts but no percentage (the same minimum as survey results and the welfare summary). */
export const MIN_COHORT = MIN_GROUP;
/** Consultants and interns are not direct employees (the dashboard's rule): they are left out of retention and counted apart. */
const SEPARATE_TYPES = ["CONSULTANT", "INTERNSHIP"];

export interface RetentionHire {
  id: string;
  hireDate: string;
  exitDate: string | null;
  status: string;
  /** The contract type in force on the hire date, "UNKNOWN" when there was none. */
  type: string;
}

export const cohortOf = (hireDate: string): string => hireDate.slice(0, 7);
export const markDate = (hireDate: string, mark: number): string => iso(addDays(d(hireDate), mark));
/** Every member of the cohort has reached the mark: the last day of the start month plus the mark has passed. */
export const cohortComplete = (cohort: string, mark: number, today: string): boolean => markDate(monthBounds(cohort).to, mark) <= today;

export type MarkState = "RETAINED" | "LEFT" | "UNKNOWN";

/** Whether someone was still employed on their mark day: gone ON the exit date; a left-status with no exit date is unknown. */
export function stateAtMark(h: RetentionHire, mark: number): MarkState {
  if (h.exitDate === null) return (GONE_STATUSES as readonly string[]).includes(h.status) ? "UNKNOWN" : "RETAINED";
  return h.exitDate > markDate(h.hireDate, mark) ? "RETAINED" : "LEFT";
}

/** The share still employed among those whose outcome is known, to one decimal, rounded half up. Null when nobody's outcome is known. */
export function ratePct(retained: number, left: number): number | null {
  const n = retained + left;
  return n === 0 ? null : Math.floor((retained * 2000 + n) / (2 * n)) / 10;
}

export interface MarkFigure {
  /** Every cohort member has reached this mark (for the overall row: at least one cohort has). */
  measurable: boolean;
  retained: number;
  left: number;
  unknown: number;
  ratePct: number | null;
}
export interface CohortRetention {
  cohort: string;
  hires: number;
  /** Hires counted as direct whose contract type is unknown (no contract on file). */
  unknownType: number;
  /** false for a cohort under five hires: counts only, no percentage. */
  shown: boolean;
  marks: Record<RetentionMark, MarkFigure>;
}

const empty = (): MarkFigure => ({ measurable: false, retained: 0, left: 0, unknown: 0, ratePct: null });
const noMarks = () => Object.fromEntries(RETENTION_MARKS.map((m) => [m, empty()])) as Record<RetentionMark, MarkFigure>;

/** Retention for the given start months. `hires` may hold anyone; people outside the months shown are ignored. */
export function retentionRates(hires: readonly RetentionHire[], cohorts: readonly string[], today: string) {
  const inWindow = hires.filter((h) => cohorts.includes(cohortOf(h.hireDate)));
  const excludedSeparate = inWindow.filter((h) => SEPARATE_TYPES.includes(h.type)).length;
  const direct = inWindow.filter((h) => !SEPARATE_TYPES.includes(h.type));
  const statusWithoutExitDate = direct.filter((h) => h.exitDate === null && (GONE_STATUSES as readonly string[]).includes(h.status)).length;
  const exitBeforeStart = direct.filter((h) => h.exitDate !== null && h.exitDate < h.hireDate).length;

  const rows: CohortRetention[] = cohorts.map((cohort) => {
    const mine = direct.filter((h) => cohortOf(h.hireDate) === cohort);
    const shown = mine.length >= MIN_COHORT;
    const marks = noMarks();
    for (const mark of RETENTION_MARKS) {
      if (!cohortComplete(cohort, mark, today)) continue;
      const states = mine.map((h) => stateAtMark(h, mark));
      const retained = states.filter((x) => x === "RETAINED").length;
      const left = states.filter((x) => x === "LEFT").length;
      marks[mark] = { measurable: true, retained, left, unknown: states.filter((x) => x === "UNKNOWN").length, ratePct: shown ? ratePct(retained, left) : null };
    }
    return { cohort, hires: mine.length, unknownType: mine.filter((h) => h.type === "UNKNOWN").length, shown, marks };
  });

  // the overall row adds up only the cohorts that are measurable at each mark, and is always shown
  const overallMarks = noMarks();
  for (const mark of RETENTION_MARKS) {
    const done = rows.filter((r) => r.marks[mark].measurable);
    if (!done.length) continue;
    const retained = done.reduce((a, r) => a + r.marks[mark].retained, 0);
    const left = done.reduce((a, r) => a + r.marks[mark].left, 0);
    overallMarks[mark] = { measurable: true, retained, left, unknown: done.reduce((a, r) => a + r.marks[mark].unknown, 0), ratePct: ratePct(retained, left) };
  }
  const overall = { hires: rows.reduce((a, r) => a + r.hires, 0), marks: overallMarks };
  return { cohorts: rows, overall, excludedSeparate, statusWithoutExitDate, exitBeforeStart };
}
