import { watDate } from "@/lib/payroll/hourly";
import { parseWatLocal } from "@/lib/payroll/time-entry";

/**
 * Punch times (D4, slice 1): when a person arrived at a site and when they left, as the instants they are (UTC), with the Lagos calendar date they belong to.
 * Pure rules, no database. DISPLAY ONLY: a punch changes nobody's hours or pay. Late and early are worked out against the rostered shift when they are read.
 * Lagos is UTC+1 all year (no daylight saving), so a Lagos clock time is the instant one hour earlier in UTC.
 */
export const PUNCH_KINDS = ["IN", "OUT"] as const;
export type PunchKind = (typeof PUNCH_KINDS)[number];
export const PUNCH_KIND_LABEL: Record<PunchKind, string> = { IN: "Arrived", OUT: "Left" };
export const PUNCH_SOURCES = ["SUPERVISOR", "SHARED_DEVICE"] as const;
export type PunchSource = (typeof PUNCH_SOURCES)[number];
export const PUNCH_SOURCE_LABEL: Record<PunchSource, string> = { SUPERVISOR: "Entered by a supervisor", SHARED_DEVICE: "Shared device at the site" };

/** The founder's rule (D4): a device clock more than 5 minutes away from the server's is flagged. */
export const MAX_SKEW_MINUTES = 5;
/** A time may be at most this far ahead of the server clock (a little slack for clocks that differ), never further. */
export const FUTURE_TOLERANCE_MINUTES = 5;
export const MAX_REASON = 500;
/** A leaving time closes an arrival of the same shift only if that arrival was at most this long before it. */
export const MAX_SHIFT_HOURS = 24;

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** True when the device clock is more than 5 minutes from the server clock. Without a device time nothing can be judged, so it is not flagged. */
export function clockSkewed(deviceAt: Date | null, serverAt: Date): boolean {
  if (!deviceAt) return false;
  return Math.abs(deviceAt.getTime() - serverAt.getTime()) > MAX_SKEW_MINUTES * MINUTE_MS;
}

/** Why a punch time cannot be accepted, or null. It must be a real instant, on a whole minute, and not in the future. */
export function checkPunchTime(punchedAt: Date, serverAt: Date): string | null {
  const ms = punchedAt instanceof Date ? punchedAt.getTime() : Number.NaN;
  if (!Number.isFinite(ms)) return "That is not a valid date and time.";
  if (ms % MINUTE_MS !== 0) return "A punch time must be on a whole minute.";
  if (ms > serverAt.getTime() + FUTURE_TOLERANCE_MINUTES * MINUTE_MS) return "A punch cannot be in the future.";
  return null;
}

/**
 * The Lagos date a punch belongs to. An arrival belongs to the date it happened on. A leaving time belongs to the date of the arrival it closes, so a night
 * shift stays on its start date (founder's rule); with no arrival to close, or one more than 24 hours earlier, it belongs to its own Lagos date.
 */
export function punchDate(kind: PunchKind, punchedAt: Date, openIn: { punchedAt: Date; localDate: string } | null): string {
  if (kind === "OUT" && openIn) {
    const gap = punchedAt.getTime() - openIn.punchedAt.getTime();
    if (gap >= 0 && gap <= MAX_SHIFT_HOURS * 60 * MINUTE_MS) return openIn.localDate;
  }
  return watDate(punchedAt);
}

/** A shift as the roster holds it: minutes from midnight; an end at or before the start means it ends the next day. */
export interface ScheduledShift {
  startMinute: number;
  endMinute: number;
}
export interface ScheduleWindow {
  startMinute: number;
  /** Minutes from the midnight that starts the shift's date, so a night shift ends after 1440. */
  endMinute: number;
}

/** From the earliest start to the latest end of the shifts rostered for one person on one day (a 24-hour double has two). Null when nothing is rostered. */
export function scheduleWindow(shifts: readonly ScheduledShift[]): ScheduleWindow | null {
  if (!shifts.length) return null;
  const ends = shifts.map((s) => (s.endMinute <= s.startMinute ? s.endMinute + DAY_MINUTES : s.endMinute));
  return { startMinute: Math.min(...shifts.map((s) => s.startMinute)), endMinute: Math.max(...ends) };
}

/**
 * Whole minutes late (after the window's start) and early (before its end), each at least 0, measured from the Lagos date the shift starts on.
 * Null when there is no rostered shift or the punch is missing. No grace and no rounding yet: those are per client and not set.
 */
export function lateEarly(date: string, window: ScheduleWindow | null, inAt: Date | null, outAt: Date | null): { lateMinutes: number | null; earlyMinutes: number | null } {
  if (!window) return { lateMinutes: null, earlyMinutes: null };
  const midnight = parseWatLocal(`${date}T00:00`).getTime();
  const start = midnight + window.startMinute * MINUTE_MS;
  const end = midnight + window.endMinute * MINUTE_MS;
  return {
    lateMinutes: inAt ? Math.max(0, Math.floor((inAt.getTime() - start) / MINUTE_MS)) : null,
    earlyMinutes: outAt ? Math.max(0, Math.floor((end - outAt.getTime()) / MINUTE_MS)) : null,
  };
}

/** The punches that still count: a corrected punch is kept for the record but replaced by the row that supersedes it, and so on down a chain. */
export function effectiveOnly<T extends { id: string; supersedesId: string | null }>(rows: readonly T[]): T[] {
  const replaced = new Set(rows.map((r) => r.supersedesId).filter((x): x is string => Boolean(x)));
  return rows.filter((r) => !replaced.has(r.id));
}

export interface DayPunch {
  kind: PunchKind;
  punchedAt: Date;
  skewed: boolean;
}
export interface DaySummary {
  firstIn: Date | null;
  lastOut: Date | null;
  lateMinutes: number | null;
  earlyMinutes: number | null;
  missingIn: boolean;
  missingOut: boolean;
  skewed: boolean;
}

/** One person's one day: the first arrival and the last leaving, how late and early against the roster, what is missing, and whether any punch came from a skewed clock. */
export function summariseDay(date: string, punches: readonly DayPunch[], window: ScheduleWindow | null): DaySummary {
  const ins = punches.filter((p) => p.kind === "IN").map((p) => p.punchedAt.getTime());
  const outs = punches.filter((p) => p.kind === "OUT").map((p) => p.punchedAt.getTime());
  const firstIn = ins.length ? new Date(Math.min(...ins)) : null;
  const lastOut = outs.length ? new Date(Math.max(...outs)) : null;
  return { firstIn, lastOut, ...lateEarly(date, window, firstIn, lastOut), missingIn: !firstIn, missingOut: !lastOut, skewed: punches.some((p) => p.skewed) };
}

export interface RawPunch {
  kind: string;
  employeeId: string;
  beatId: string;
  /** Nigerian wall-clock time, YYYY-MM-DDTHH:mm */
  punchedAt: string;
  source: string;
  reason: string | null;
}

/** Why the shape of a request is wrong (before anything is looked up), or null. */
export function validatePunchShape(raw: RawPunch): string | null {
  if (!(PUNCH_KINDS as readonly string[]).includes(raw.kind)) return "Choose whether the person arrived or left.";
  if (!raw.employeeId) return "Choose the person.";
  if (!raw.beatId) return "Choose the site.";
  if (!(PUNCH_SOURCES as readonly string[]).includes(raw.source)) return "Choose the source of the time.";
  try {
    parseWatLocal(raw.punchedAt);
  } catch {
    return "Enter the date and time as YYYY-MM-DDTHH:mm in Nigerian time.";
  }
  if (raw.reason !== null && (raw.reason.trim().length < 1 || raw.reason.trim().length > MAX_REASON)) return `Give a reason of 1 to ${MAX_REASON} characters.`;
  return null;
}
