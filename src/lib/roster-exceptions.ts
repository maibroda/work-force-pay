import { d, iso } from "./dates";
import { shiftMinutes } from "./shifts";

/**
 * Roster exceptions (D3 follow-on): a swap, cover or 24-hour double is asked for, and only when someone else approves does it change the roster PLAN.
 * Pure functions of what they are given: they read nothing, change nothing and pay nobody. A roster is a plan; pay follows attendance, not the roster.
 *
 * - SWAP: two people exchange shifts. On the same day each takes the other's shift. On two different days each takes the other's shift on the other's day,
 *   and the day each one gave up becomes a day off on purpose.
 * - COVER: another person takes a person's shift on a day; the original person is left on a day off on purpose.
 * - DOUBLE: one person works a second shift on the same day. The two must not overlap and must be 24 hours or less together.
 *
 * What is approved is checked again against the plan as it is at that moment: a plan that has changed since the request is refused, never half-applied.
 */
export const EXCEPTION_KINDS = ["SWAP", "COVER", "DOUBLE"] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];
export const EXCEPTION_KIND_LABEL: Record<ExceptionKind, string> = { SWAP: "Swap", COVER: "Cover", DOUBLE: "24-hour double" };
export const MAX_REASON = 500;
export const MAX_DOUBLE_MINUTES = 24 * 60;

export interface PlanCell {
  shiftDefinitionId: string | null;
  extraShiftDefinitionId: string | null;
}
/** The roster's entries, by person and day: key from cellKey. A person and day with no entry have no cell. */
export type PlanCells = ReadonlyMap<string, PlanCell>;
export const cellKey = (employeeId: string, date: string) => `${employeeId}|${date}`;

export interface PlanShift {
  id: string;
  code: string;
  active: boolean;
  startMinute: number;
  endMinute: number;
}

/**
 * What was asked for, with the shifts as they were when it was asked for.
 * SWAP: employeeId on date holds shiftDefinitionId; otherEmployeeId on otherDate holds otherShiftDefinitionId.
 * COVER: employeeId (who is not working) on date holds shiftDefinitionId; otherEmployeeId covers it.
 * DOUBLE: employeeId on date works the second shift shiftDefinitionId as well.
 */
export interface ExceptionRequest {
  kind: ExceptionKind;
  employeeId: string;
  date: string;
  otherEmployeeId: string | null;
  otherDate: string | null;
  shiftDefinitionId: string;
  otherShiftDefinitionId: string | null;
}
export interface CellChange {
  employeeId: string;
  date: string;
  /** Null = a day off on purpose */
  shiftDefinitionId: string | null;
  extraShiftDefinitionId: string | null;
}
export type PlanResult = { ok: true; changes: CellChange[] } | { ok: false; reason: string };

const validDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(d(s)) === s;

/** Null when the request says everything its kind needs; otherwise what is missing, in words. */
export function validateExceptionShape(raw: { kind: string; employeeId: string; date: string; otherEmployeeId: string | null; otherDate: string | null; extraShiftDefinitionId: string | null; reason: string }): string | null {
  if (!(EXCEPTION_KINDS as readonly string[]).includes(raw.kind)) return "Choose swap, cover or double.";
  const reason = raw.reason.trim();
  if (!reason || reason.length > MAX_REASON) return `Give a reason of 1 to ${MAX_REASON} characters.`;
  if (!raw.employeeId) return "Choose the person.";
  if (!validDate(raw.date)) return "The date must be a date such as 2089-03-07.";
  if (raw.kind === "SWAP") {
    if (!raw.otherEmployeeId) return "Choose the other person.";
    if (!validDate(raw.otherDate)) return "Give the date the other person is rostered, such as 2089-03-08.";
    if (raw.otherEmployeeId === raw.employeeId) return "A swap or cover needs two different people.";
  } else if (raw.kind === "COVER") {
    if (!raw.otherEmployeeId) return "Choose the covering person.";
    if (raw.otherEmployeeId === raw.employeeId) return "A swap or cover needs two different people.";
  } else if (!raw.extraShiftDefinitionId) return "Choose the second shift.";
  return null;
}

type Built = { ok: true; request: ExceptionRequest } | { ok: false; reason: string };

/** Reads the shifts a request is about from the plan as it is now. Refuses what cannot be asked for at all (for example a person with no shift that day). */
export function buildRequest(raw: { kind: ExceptionKind; employeeId: string; date: string; otherEmployeeId: string | null; otherDate: string | null; extraShiftDefinitionId: string | null }, cells: PlanCells): Built {
  const mine = cells.get(cellKey(raw.employeeId, raw.date));
  if (raw.kind === "DOUBLE") {
    if (!mine || !mine.shiftDefinitionId) return { ok: false, reason: "That person is not on a shift on that day, so there is nothing to add a second shift to." };
    if (!raw.extraShiftDefinitionId) return { ok: false, reason: "Choose the second shift." };
    return { ok: true, request: { kind: "DOUBLE", employeeId: raw.employeeId, date: raw.date, otherEmployeeId: null, otherDate: null, shiftDefinitionId: raw.extraShiftDefinitionId, otherShiftDefinitionId: null } };
  }
  if (!mine || !mine.shiftDefinitionId) return { ok: false, reason: raw.kind === "COVER" ? "That person is not on a shift on that day, so there is nothing to cover." : "The first person is not on a shift on that day." };
  if (raw.kind === "COVER") return { ok: true, request: { kind: "COVER", employeeId: raw.employeeId, date: raw.date, otherEmployeeId: raw.otherEmployeeId, otherDate: null, shiftDefinitionId: mine.shiftDefinitionId, otherShiftDefinitionId: null } };
  const theirs = raw.otherEmployeeId && raw.otherDate ? cells.get(cellKey(raw.otherEmployeeId, raw.otherDate)) : undefined;
  if (!theirs || !theirs.shiftDefinitionId) return { ok: false, reason: "The other person is not on a shift on that day." };
  return { ok: true, request: { kind: "SWAP", employeeId: raw.employeeId, date: raw.date, otherEmployeeId: raw.otherEmployeeId, otherDate: raw.otherDate, shiftDefinitionId: mine.shiftDefinitionId, otherShiftDefinitionId: theirs.shiftDefinitionId } };
}

const CHANGED = "The roster has changed since this was asked for. Cancel it and ask again.";
const no = (reason: string): PlanResult => ({ ok: false, reason });

/**
 * What the plan would look like after the request, or why it cannot be done. `names` says how to call a person in a message (default: their id).
 * Nothing is changed here: the caller applies `changes` only when the request has been approved by someone else.
 */
export function planException(req: ExceptionRequest, cells: PlanCells, shifts: ReadonlyMap<string, PlanShift>, names: ReadonlyMap<string, string> = new Map()): PlanResult {
  const who = (id: string) => names.get(id) ?? id;
  const cell = (id: string, date: string) => cells.get(cellKey(id, date));
  const retired = (id: string | null) => {
    if (!id) return null;
    const s = shifts.get(id);
    return !s || !s.active ? (s ? `The shift ${s.code} is retired and cannot be used.` : "Shift not found in your company's list.") : null;
  };

  if (req.kind === "DOUBLE") {
    const mine = cell(req.employeeId, req.date);
    if (!mine || !mine.shiftDefinitionId) return no(CHANGED);
    if (mine.extraShiftDefinitionId) return no(`${who(req.employeeId)} is already on a double that day.`);
    const bad = retired(mine.shiftDefinitionId) ?? retired(req.shiftDefinitionId);
    if (bad) return no(bad);
    if (mine.shiftDefinitionId === req.shiftDefinitionId) return no("Choose a different shift for the second one.");
    const first = shifts.get(mine.shiftDefinitionId)!;
    const second = shifts.get(req.shiftDefinitionId)!;
    const len1 = shiftMinutes(first.startMinute, first.endMinute);
    const len2 = shiftMinutes(second.startMinute, second.endMinute);
    if (first.startMinute < second.startMinute + len2 && second.startMinute < first.startMinute + len1) return no(`The shifts ${first.code} and ${second.code} overlap, so one person cannot work both.`);
    if (len1 + len2 > MAX_DOUBLE_MINUTES) return no(`The shifts ${first.code} and ${second.code} together run longer than 24 hours.`);
    return { ok: true, changes: [{ employeeId: req.employeeId, date: req.date, shiftDefinitionId: mine.shiftDefinitionId, extraShiftDefinitionId: req.shiftDefinitionId }] };
  }

  const otherId = req.otherEmployeeId;
  if (!otherId) return no(CHANGED);
  const mine = cell(req.employeeId, req.date);
  if (!mine || mine.shiftDefinitionId !== req.shiftDefinitionId) return no(CHANGED);
  if (mine.extraShiftDefinitionId) return no(`${who(req.employeeId)} is on a double that day, which cannot be swapped or covered.`);

  if (req.kind === "COVER") {
    const bad = retired(req.shiftDefinitionId);
    if (bad) return no(bad);
    const theirs = cell(otherId, req.date);
    if (theirs && theirs.shiftDefinitionId) return no(`${who(otherId)} is already on a shift that day.`);
    return {
      ok: true,
      changes: [
        { employeeId: req.employeeId, date: req.date, shiftDefinitionId: null, extraShiftDefinitionId: null },
        { employeeId: otherId, date: req.date, shiftDefinitionId: req.shiftDefinitionId, extraShiftDefinitionId: null },
      ],
    };
  }

  // SWAP
  const otherDate = req.otherDate;
  const otherShift = req.otherShiftDefinitionId;
  if (!otherDate || !otherShift) return no(CHANGED);
  const theirs = cell(otherId, otherDate);
  if (!theirs || theirs.shiftDefinitionId !== otherShift) return no(CHANGED);
  if (theirs.extraShiftDefinitionId) return no(`${who(otherId)} is on a double that day, which cannot be swapped or covered.`);
  const bad = retired(req.shiftDefinitionId) ?? retired(otherShift);
  if (bad) return no(bad);
  if (otherDate === req.date) {
    if (req.shiftDefinitionId === otherShift) return no("Both people are on the same shift that day, so swapping changes nothing.");
    return {
      ok: true,
      changes: [
        { employeeId: req.employeeId, date: req.date, shiftDefinitionId: otherShift, extraShiftDefinitionId: null },
        { employeeId: otherId, date: req.date, shiftDefinitionId: req.shiftDefinitionId, extraShiftDefinitionId: null },
      ],
    };
  }
  const aOnTheirDay = cell(req.employeeId, otherDate);
  if (aOnTheirDay && aOnTheirDay.shiftDefinitionId) return no(`${who(req.employeeId)} is already on a shift on ${otherDate}.`);
  const bOnMyDay = cell(otherId, req.date);
  if (bOnMyDay && bOnMyDay.shiftDefinitionId) return no(`${who(otherId)} is already on a shift on ${req.date}.`);
  return {
    ok: true,
    changes: [
      { employeeId: req.employeeId, date: req.date, shiftDefinitionId: null, extraShiftDefinitionId: null },
      { employeeId: req.employeeId, date: otherDate, shiftDefinitionId: otherShift, extraShiftDefinitionId: null },
      { employeeId: otherId, date: otherDate, shiftDefinitionId: null, extraShiftDefinitionId: null },
      { employeeId: otherId, date: req.date, shiftDefinitionId: req.shiftDefinitionId, extraShiftDefinitionId: null },
    ],
  };
}
