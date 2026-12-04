/**
 * Shift definitions (D3, slice 1): the rules that make a shift valid, with no database.
 * A shift is a start and an end on the clock (Lagos time, as the company means it), an unpaid break and a night flag.
 * Times are kept as whole minutes from midnight (0 to 1439), so there is no time zone in the data. A shift that ends at or before
 * its start crosses midnight; the same time again means a full 24 hours (the "double"). Nothing here touches pay: it only describes a shift.
 */
export const SHIFT_CODE_MAX = 12;
export const SHIFT_NAME_MAX = 60;
const DAY_MINUTES = 1440;

/** "07:00" to 420. Null when it is not a clock time between 00:00 and 23:59. */
export function parseClock(text: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof text === "string" ? text.trim() : "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function formatClock(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The shift runs past midnight when it ends at or before its start (the same time again is a full 24 hours). */
export function crossesMidnight(startMinute: number, endMinute: number): boolean {
  return endMinute <= startMinute;
}

/** Length of the shift in minutes, from start to end, across midnight where needed. 24 hours is the most. */
export function shiftMinutes(startMinute: number, endMinute: number): number {
  return crossesMidnight(startMinute, endMinute) ? DAY_MINUTES - startMinute + endMinute : endMinute - startMinute;
}

/** Minutes that are paid: the length minus the unpaid break. */
export function paidMinutes(startMinute: number, endMinute: number, unpaidBreakMinutes: number): number {
  return shiftMinutes(startMinute, endMinute) - unpaidBreakMinutes;
}

/** 720 becomes "12h", 690 becomes "11h 30m", 45 becomes "45m". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Trimmed and upper-cased; letters, numbers, dash and underscore only, up to 12 characters. Null if it is not usable. */
export function normaliseShiftCode(text: string): string | null {
  const t = typeof text === "string" ? text.trim().toUpperCase() : "";
  return t.length >= 1 && t.length <= SHIFT_CODE_MAX && /^[A-Z0-9_-]+$/.test(t) ? t : null;
}

export interface ShiftInput {
  code: string;
  name: string;
  start: string;
  end: string;
  unpaidBreakMinutes: number;
  isNight: boolean;
}
export interface ShiftValue {
  code: string;
  name: string;
  startMinute: number;
  endMinute: number;
  unpaidBreakMinutes: number;
  isNight: boolean;
}
export type ShiftCheck = { ok: true; value: ShiftValue } | { ok: false; message: string };

/** Checks a whole shift and says, in plain words, the first thing that cannot be right. */
export function checkShift(input: ShiftInput): ShiftCheck {
  const code = normaliseShiftCode(input.code);
  if (!code) return { ok: false, message: `The shift code is required: letters, numbers, dash or underscore, up to ${SHIFT_CODE_MAX} characters (for example D12).` };
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, message: "The shift name is required." };
  if (name.length > SHIFT_NAME_MAX) return { ok: false, message: `The shift name can be at most ${SHIFT_NAME_MAX} characters.` };
  const startMinute = parseClock(input.start);
  if (startMinute === null) return { ok: false, message: "The start time must be a clock time such as 07:00." };
  const endMinute = parseClock(input.end);
  if (endMinute === null) return { ok: false, message: "The end time must be a clock time such as 19:00." };
  const brk = input.unpaidBreakMinutes;
  if (typeof brk !== "number" || !Number.isFinite(brk)) return { ok: false, message: "The unpaid break must be a number of minutes (0 for none)." };
  if (!Number.isInteger(brk)) return { ok: false, message: "The unpaid break must be a whole number of minutes." };
  if (brk < 0) return { ok: false, message: "The unpaid break cannot be negative: use 0 for none." };
  if (brk >= shiftMinutes(startMinute, endMinute)) return { ok: false, message: "The unpaid break must be shorter than the shift, or nothing is left to pay." };
  return { ok: true, value: { code, name, startMinute, endMinute, unpaidBreakMinutes: brk, isNight: !!input.isNight } };
}
