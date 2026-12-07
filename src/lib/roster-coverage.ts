import { d, eachDay, iso } from "./dates";
import { weekdayIndex } from "./rosters";
import { formatClock, shiftMinutes } from "./shifts";

/**
 * Coverage warnings on rosters (D3, slice 3b). Pure functions of what they are given: they read nothing and change nothing, and they only ever WARN.
 * Nothing here blocks saving, publishing or locking, and nothing here pays anyone.
 *
 * A site's need is a headcount for a shift on a weekday (for example two on D12 and two on N12, every day). For each day of a roster, and each shift with a
 * requirement, the people planned are counted: DISTINCT people on that shift that day over every roster of the site (so two rosters of the same site, or the
 * same person entered twice, count once). Fewer than required is a warning. A shift counts on the day it STARTS. Retired shifts are ignored, and so are days
 * outside the site's own start and end dates. A site with no requirements has no warnings.
 */
export const MAX_REQUIRED_COUNT = 500;
const WEEK_MINUTES = 7 * 24 * 60;
const DAY_MINUTES = 24 * 60;
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface RequirementCell {
  shiftDefinitionId: string;
  /** 0 = Monday ... 6 = Sunday */
  weekday: number;
  requiredCount: number;
}
export interface CoverageShift {
  id: string;
  code: string;
  startMinute: number;
  endMinute: number;
  active: boolean;
}
export interface CoverageEntry {
  employeeId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Null for a day off set on purpose. */
  shiftDefinitionId: string | null;
}
export interface CoverageWarning {
  kind: "COVERAGE";
  date: string;
  shiftDefinitionId: string;
  shiftCode: string;
  required: number;
  planned: number;
  message: string;
}

export function checkCoverage(input: {
  /** YYYY-MM-DD, the days of the roster being checked */
  from: string;
  to: string;
  /** The site's own start and end dates, when it has them (YYYY-MM-DD). */
  siteStart?: string | null;
  siteEnd?: string | null;
  requirements: RequirementCell[];
  shifts: CoverageShift[];
  /** Entries of EVERY roster of the site that fall on the days checked. */
  entries: CoverageEntry[];
}): CoverageWarning[] {
  const shiftById = new Map(input.shifts.map((s) => [s.id, s]));
  const live = input.requirements.filter((r) => r.requiredCount > 0 && shiftById.get(r.shiftDefinitionId)?.active);
  if (!live.length) return [];
  const people = new Map<string, Set<string>>(); // "date|shift" -> distinct people
  for (const e of input.entries) {
    if (!e.shiftDefinitionId) continue;
    const key = `${e.date}|${e.shiftDefinitionId}`;
    if (!people.has(key)) people.set(key, new Set());
    people.get(key)!.add(e.employeeId);
  }
  const out: CoverageWarning[] = [];
  for (const day of eachDay(d(input.from), d(input.to))) {
    const date = iso(day);
    if ((input.siteStart && date < input.siteStart) || (input.siteEnd && date > input.siteEnd)) continue;
    const weekday = weekdayIndex(day);
    for (const r of live) {
      if (r.weekday !== weekday) continue;
      const shift = shiftById.get(r.shiftDefinitionId)!;
      const planned = people.get(`${date}|${shift.id}`)?.size ?? 0;
      if (planned < r.requiredCount) {
        const short = r.requiredCount - planned;
        out.push({ kind: "COVERAGE", date, shiftDefinitionId: shift.id, shiftCode: shift.code, required: r.requiredCount, planned, message: `The shift ${shift.code} needs ${r.requiredCount} ${r.requiredCount === 1 ? "person" : "people"} and has ${planned}: short by ${short}.` });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.shiftCode.localeCompare(b.shiftCode));
}

export interface WeekWindow {
  /** Minutes from Monday 00:00 */
  start: number;
  minutes: number;
}

/**
 * The stretches of the week in which no shift is required at all, as information (not a warning): a night that has no requirement, a weekend, and so on.
 * Null when the site has no requirement set. A shift required on Sunday night runs into Monday morning, and the end of the week joins the start of the next.
 */
export function uncoveredWindows(requirements: RequirementCell[], shifts: CoverageShift[]): WeekWindow[] | null {
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const live = requirements.filter((r) => r.requiredCount > 0 && shiftById.get(r.shiftDefinitionId)?.active);
  if (!live.length) return null;
  const covered: Array<[number, number]> = [];
  for (const r of live) {
    const s = shiftById.get(r.shiftDefinitionId)!;
    const start = r.weekday * DAY_MINUTES + s.startMinute;
    const end = start + shiftMinutes(s.startMinute, s.endMinute);
    if (end <= WEEK_MINUTES) covered.push([start, end]);
    else {
      covered.push([start, WEEK_MINUTES]);
      covered.push([0, end - WEEK_MINUTES]);
    }
  }
  covered.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const c of covered) {
    const last = merged[merged.length - 1];
    if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]);
    else merged.push([c[0], c[1]]);
  }
  const gaps: Array<[number, number]> = [];
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) gaps.push([cursor, s]);
    cursor = e;
  }
  if (cursor < WEEK_MINUTES) gaps.push([cursor, WEEK_MINUTES]);
  // a gap at the very end of the week and one at the very start are one gap
  if (gaps.length > 1 && gaps[0][0] === 0 && gaps[gaps.length - 1][1] === WEEK_MINUTES) {
    const first = gaps.shift()!;
    const last = gaps.pop()!;
    gaps.push([last[0], WEEK_MINUTES + first[1]]); // listed last, as it starts last
  }
  return gaps.map(([s, e]) => ({ start: s, minutes: e - s }));
}

/** "Fri 19:00 to Mon 07:00" */
export function describeWindow(w: WeekWindow): string {
  const at = (m: number) => {
    const t = ((m % WEEK_MINUTES) + WEEK_MINUTES) % WEEK_MINUTES;
    return `${WEEKDAY_NAMES[Math.floor(t / DAY_MINUTES)]} ${formatClock(t % DAY_MINUTES)}`;
  };
  return `${at(w.start)} to ${at(w.start + w.minutes)}`;
}

/** Null when the cells are usable; otherwise what is wrong, in words. */
export function validateRequirementCells(cells: RequirementCell[]): string | null {
  const seen = new Set<string>();
  for (const c of cells) {
    if (!Number.isInteger(c.weekday) || c.weekday < 0 || c.weekday > 6) return "Each requirement needs a day from Monday to Sunday.";
    if (!Number.isInteger(c.requiredCount) || c.requiredCount < 1 || c.requiredCount > MAX_REQUIRED_COUNT) return `The number of people needed must be a whole number from 1 to ${MAX_REQUIRED_COUNT}; leave a day blank when nobody is needed.`;
    const key = `${c.shiftDefinitionId}|${c.weekday}`;
    if (seen.has(key)) return "A shift can be given only once for each day.";
    seen.add(key);
  }
  return null;
}
