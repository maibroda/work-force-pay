import { d, iso } from "./dates";
import { mondayOf } from "./rosters";
import { formatDuration, paidMinutes, shiftMinutes } from "./shifts";

/**
 * Warnings on rosters (D3, slice 3a). A pure function of the entries it is given: it reads nothing and changes nothing, and it only ever WARNS.
 * Nothing here blocks saving, publishing or locking, and nothing here pays anyone.
 *
 * - Weekly hours: the paid hours (length minus the unpaid break) of a person's shifts in one Monday-to-Sunday week, over every roster and every client,
 *   against the limit. A person with several clients in the week is held to the LOWEST limit among them.
 * - Minimum rest: the time from the end of one shift to the start of the next one of the same person, across midnight and across rosters. Where the two
 *   shifts belong to different clients the STRICTER minimum applies. Two shifts that overlap are always flagged.
 * - Approved leave: a shift on a day of approved leave.
 * A day off set on purpose (no shift) is never counted.
 */
export const DEFAULT_WEEKLY_HOURS_CAP = 60;
export const DEFAULT_MIN_REST_HOURS = 8;
export const MAX_WEEKLY_HOURS_CAP = 168;
export const MAX_MIN_REST_HOURS = 24;

export interface CheckShift {
  code: string;
  startMinute: number;
  endMinute: number;
  unpaidBreakMinutes: number;
}
export interface CheckEntry {
  employeeId: string;
  /** YYYY-MM-DD */
  date: string;
  clientId: string;
  rosterId: string;
  /** Null for a day off set on purpose. */
  shift: CheckShift | null;
}
/** A client's own settings; null means "use the default". */
export interface ClientRule {
  weeklyHoursCap: number | null;
  minRestHours: number | null;
}
export interface ApprovedLeaveSpan {
  employeeId: string;
  startDate: string;
  endDate: string;
}
export type RosterWarningKind = "WEEKLY_HOURS" | "MIN_REST" | "LEAVE";
export interface RosterWarning {
  kind: RosterWarningKind;
  employeeId: string;
  /** The Monday of the week for WEEKLY_HOURS; the day of the later shift for MIN_REST; the day of the shift for LEAVE. */
  date: string;
  message: string;
  /** The rosters whose entries the warning is about. */
  rosterIds: string[];
}

const KIND_ORDER: Record<RosterWarningKind, number> = { WEEKLY_HOURS: 0, MIN_REST: 1, LEAVE: 2 };
const capOf = (rules: ReadonlyMap<string, ClientRule>, clientId: string) => rules.get(clientId)?.weeklyHoursCap ?? DEFAULT_WEEKLY_HOURS_CAP;
const restOf = (rules: ReadonlyMap<string, ClientRule>, clientId: string) => rules.get(clientId)?.minRestHours ?? DEFAULT_MIN_REST_HOURS;
const unique = (xs: string[]) => [...new Set(xs)];
/** Minutes since the start of 1970 for a date and a minute of the day, so that a gap between two shifts is a plain subtraction. */
const startAt = (e: CheckEntry & { shift: CheckShift }) => (d(e.date).getTime() / 60000) + e.shift.startMinute;
const endAt = (e: CheckEntry & { shift: CheckShift }) => startAt(e) + shiftMinutes(e.shift.startMinute, e.shift.endMinute);
type Real = CheckEntry & { shift: CheckShift };

export function checkRosterEntries(input: { entries: CheckEntry[]; rules: ReadonlyMap<string, ClientRule>; leaves: ApprovedLeaveSpan[] }): RosterWarning[] {
  const { rules, leaves } = input;
  const real = input.entries.filter((e): e is Real => e.shift !== null);
  const byPerson = new Map<string, Real[]>();
  for (const e of real) byPerson.set(e.employeeId, [...(byPerson.get(e.employeeId) ?? []), e]);
  const out: RosterWarning[] = [];

  for (const [employeeId, list] of byPerson) {
    // weekly hours
    const weeks = new Map<string, Real[]>();
    for (const e of list) {
      const key = iso(mondayOf(d(e.date)));
      weeks.set(key, [...(weeks.get(key) ?? []), e]);
    }
    for (const [monday, es] of weeks) {
      const total = es.reduce((s, e) => s + paidMinutes(e.shift.startMinute, e.shift.endMinute, e.shift.unpaidBreakMinutes), 0);
      const cap = Math.min(...unique(es.map((e) => e.clientId)).map((c) => capOf(rules, c)));
      if (total > cap * 60)
        out.push({ kind: "WEEKLY_HOURS", employeeId, date: monday, message: `Planned ${formatDuration(total)} of paid work in the week starting ${monday}, above the limit of ${formatDuration(cap * 60)}.`, rosterIds: unique(es.map((e) => e.rosterId)) });
    }

    // minimum rest, and overlaps: each shift against the latest end so far
    const sorted = [...list].sort((a, b) => startAt(a) - startAt(b) || endAt(a) - endAt(b));
    let latest: Real | null = null;
    for (const cur of sorted) {
      if (latest) {
        const gap = startAt(cur) - endAt(latest);
        const need = Math.max(restOf(rules, latest.clientId), restOf(rules, cur.clientId)) * 60;
        if (gap < 0)
          out.push({ kind: "MIN_REST", employeeId, date: cur.date, message: `The shift ${cur.shift.code} overlaps the shift ${latest.shift.code} on ${latest.date}.`, rosterIds: unique([latest.rosterId, cur.rosterId]) });
        else if (gap < need)
          out.push({ kind: "MIN_REST", employeeId, date: cur.date, message: `${gap === 0 ? "No rest" : `Only ${formatDuration(gap)} of rest`} after the shift ${latest.shift.code} on ${latest.date}, below the minimum of ${formatDuration(need)}.`, rosterIds: unique([latest.rosterId, cur.rosterId]) });
      }
      if (!latest || endAt(cur) > endAt(latest)) latest = cur;
    }

    // approved leave
    for (const e of list) {
      const hit = leaves.find((l) => l.employeeId === employeeId && l.startDate <= e.date && e.date <= l.endDate);
      if (hit) out.push({ kind: "LEAVE", employeeId, date: e.date, message: `The shift ${e.shift.code} falls on approved leave (${hit.startDate} to ${hit.endDate}).`, rosterIds: [e.rosterId] });
    }
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.employeeId.localeCompare(b.employeeId) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/** Null when the settings are usable; otherwise what is wrong, in words. Blank (null) means the default. */
export function checkClientRule(rule: ClientRule): string | null {
  const cap = rule.weeklyHoursCap;
  if (cap !== null) {
    if (!Number.isInteger(cap)) return "The weekly hours limit must be a whole number of hours.";
    if (cap < 1 || cap > MAX_WEEKLY_HOURS_CAP) return `The weekly hours limit must be from 1 to ${MAX_WEEKLY_HOURS_CAP} hours.`;
  }
  const rest = rule.minRestHours;
  if (rest !== null) {
    if (!Number.isInteger(rest)) return "The minimum rest must be a whole number of hours.";
    if (rest < 0 || rest > MAX_MIN_REST_HOURS) return `The minimum rest must be from 0 to ${MAX_MIN_REST_HOURS} hours.`;
  }
  return null;
}
