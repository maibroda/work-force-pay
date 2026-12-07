import { addDays, d, iso } from "@/lib/dates";

/**
 * Rosters (D3, slice 2): the rules that need no database. A roster is a plan only: it never pays anyone.
 * Weeks run Monday to Sunday; weekday 0 is Monday and 6 is Sunday. A rotation is a pattern of 1 to 8 weeks: for each weekday of each week a shift, or a day off.
 * A person starts on the rotation at a chosen week of its cycle (the offset), so two teams on the same rotation are a week or more apart.
 */
export const ROTATION_MAX_WEEKS = 8;
export const ROSTER_MAX_DAYS = 366;

const DAY_MS = 86_400_000;

/** Monday is 0 and Sunday is 6. */
export function weekdayIndex(date: Date): number {
  return (date.getUTCDay() + 6) % 7;
}

/** The Monday on or before the date (the date itself when it is a Monday). */
export function mondayOf(date: Date): Date {
  return addDays(date, -weekdayIndex(date));
}

export const cellKey = (week: number, weekday: number) => `${week}:${weekday}`;

const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * The shift a person works on a date by a rotation, or null for a day off.
 * Weeks are counted from the Monday of the week of `anchor` (week 0), then moved on by the person's offset, and wrap round the cycle,
 * also for dates before the anchor. A weekday with no entry in the pattern is a day off.
 * @param cells shift ids (or null) keyed by cellKey(week, weekday)
 */
export function rotationShiftOn(cycleWeeks: number, cells: ReadonlyMap<string, string | null>, anchor: Date, offsetWeeks: number, date: Date): string | null {
  const weeksSince = Math.round((mondayOf(date).getTime() - mondayOf(anchor).getTime()) / (7 * DAY_MS));
  const week = mod(weeksSince + offsetWeeks, cycleWeeks);
  return cells.get(cellKey(week, weekdayIndex(date))) ?? null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function validIsoDay(text: unknown): boolean {
  if (typeof text !== "string" || !ISO_DAY.test(text)) return false;
  const x = d(text);
  return !Number.isNaN(x.getTime()) && iso(x) === text;
}

/** Null when the range is fine; otherwise the first thing wrong, in plain words. One day is allowed; the longest is a year and a day (366 days). */
export function checkRosterRange(startIso: string, endIso: string): string | null {
  if (!validIsoDay(startIso)) return "The start date must be a date such as 2027-03-01.";
  if (!validIsoDay(endIso)) return "The end date must be a date such as 2027-03-28.";
  const days = Math.round((d(endIso).getTime() - d(startIso).getTime()) / DAY_MS) + 1;
  if (days < 1) return "The end date cannot be before the start date.";
  if (days > ROSTER_MAX_DAYS) return `A roster can cover at most ${ROSTER_MAX_DAYS} days. Make two rosters for a longer stretch.`;
  return null;
}

export interface RawRosterRow {
  row: number;
  employeeNumber: unknown;
  date: unknown;
  shift: unknown;
}
export interface RosterImportEntry {
  row: number;
  employeeNumber: string;
  date: string;
  /** The shift code, upper-cased; null for a day off (OFF). */
  shiftCode: string | null;
}
export interface RosterImportError {
  row: number;
  message: string;
}

/**
 * Reads the rows of an import (from a spreadsheet) into entries, and says which row is wrong and why. The same person and date twice in one file is refused.
 * Whether the employee exists, is deployed at the site and the shift code is real is checked afterwards, against the company's records.
 */
export function parseRosterImportRows(raw: RawRosterRow[]): { entries: RosterImportEntry[]; errors: RosterImportError[] } {
  const entries: RosterImportEntry[] = [];
  const errors: RosterImportError[] = [];
  const seen = new Map<string, number>();
  for (const r of raw) {
    const employeeNumber = typeof r.employeeNumber === "string" ? r.employeeNumber.trim() : typeof r.employeeNumber === "number" ? String(r.employeeNumber) : "";
    if (!employeeNumber) {
      errors.push({ row: r.row, message: `Row ${r.row}: the employee number is missing.` });
      continue;
    }
    const dateIso = r.date instanceof Date && !Number.isNaN(r.date.getTime()) ? iso(r.date) : typeof r.date === "string" ? r.date.trim() : "";
    if (!validIsoDay(dateIso)) {
      errors.push({ row: r.row, message: `Row ${r.row}: the date must be a real date such as 2027-03-01.` });
      continue;
    }
    const shiftText = typeof r.shift === "string" ? r.shift.trim() : "";
    if (!shiftText) {
      errors.push({ row: r.row, message: `Row ${r.row}: the shift is missing (a shift code, or OFF for a day off).` });
      continue;
    }
    const key = `${employeeNumber.toUpperCase()}|${dateIso}`;
    const first = seen.get(key);
    if (first !== undefined) {
      errors.push({ row: r.row, message: `Row ${r.row}: ${employeeNumber} on ${dateIso} appears again; it is already on row ${first}.` });
      continue;
    }
    seen.set(key, r.row);
    entries.push({ row: r.row, employeeNumber, date: dateIso, shiftCode: shiftText.toUpperCase() === "OFF" ? null : shiftText.toUpperCase() });
  }
  return { entries, errors };
}
