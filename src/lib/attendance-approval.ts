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

/** How a status reads on a screen. Only WAITING holds a payroll up. */
export function approvalLabel(status: ApprovalStatus): { text: string; tone: "gray" | "amber" | "green"; holdsPayroll: boolean } {
  if (status === "WAITING") return { text: "Waiting for approval", tone: "amber", holdsPayroll: true };
  if (status === "APPROVED") return { text: "Approved", tone: "green", holdsPayroll: false };
  return { text: "Not required", tone: "gray", holdsPayroll: false };
}

const FIELD_WORDS: Array<[key: string, word: string]> = [
  ["attendanceStatus", "attendance"],
  ["hoursWorked", "hours"],
  ["overtimeHours", "overtime hours"],
  ["shift", "shift"],
  ["supervisor", "supervisor"],
  ["remarks", "note"],
];

/** What a history entry changed, old to new, in plain words (for example "attendance: PRESENT → ABSENT; hours: 12 → 0"). An approval or its withdrawal changes no value of the day, so says nothing. */
export function describeChange(before: unknown, after: unknown): string {
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return "";
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const show = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : String(v));
  const parts: string[] = [];
  for (const [key, word] of FIELD_WORDS) if (show(b[key]) !== show(a[key])) parts.push(`${word}: ${show(b[key])} → ${show(a[key])}`);
  if (b.beatId !== a.beatId) parts.push("site changed");
  return parts.join("; ");
}
