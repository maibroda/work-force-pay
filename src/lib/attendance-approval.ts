/**
 * Attendance approval and correction history (core workflow audit gaps G1 and G2). Pure rules, no database.
 *
 * A day starts WAITING (when the company requires approval and the day is on or after the date it was switched on) or NOT_REQUIRED. Only WAITING stops a payroll from being approved.
 * A save is a "correction" only if it actually changes something: saving the same values again is not one.
 */
export type ApprovalStatus = "NOT_REQUIRED" | "WAITING" | "APPROVED";

/** The part of an attendance day that a correction can change (what pay and billing read, plus the notes). */
export interface DayValues {
  beatId: string;
  shift: string;
  attendanceStatus: string;
  hoursWorked: number;
  overtimeHours: number;
  supervisor: string | null;
  remarks: string | null;
}

const text = (v: string | null | undefined) => (v == null || v.trim() === "" ? null : v.trim());

/** Names of the fields whose values differ. Empty means the save changes nothing. Hours are compared as numbers (12 is 12.00); an empty note is no note. */
export function changedFields(before: DayValues, after: DayValues): string[] {
  const out: string[] = [];
  if (before.beatId !== after.beatId) out.push("beatId");
  if (before.shift !== after.shift) out.push("shift");
  if (before.attendanceStatus !== after.attendanceStatus) out.push("attendanceStatus");
  if (Number(before.hoursWorked) !== Number(after.hoursWorked)) out.push("hoursWorked");
  if (Number(before.overtimeHours) !== Number(after.overtimeHours)) out.push("overtimeHours");
  if (text(before.supervisor) !== text(after.supervisor)) out.push("supervisor");
  if (text(before.remarks) !== text(after.remarks)) out.push("remarks");
  return out;
}

/** Where a day (ISO date, yyyy-mm-dd) starts, or goes back to after a correction. `from` is the date approval was switched on for the company. */
export function statusForDay(o: { required: boolean; from: string | null; day: string }): ApprovalStatus {
  if (!o.required) return "NOT_REQUIRED";
  if (o.from && o.day < o.from) return "NOT_REQUIRED";
  return "WAITING";
}
