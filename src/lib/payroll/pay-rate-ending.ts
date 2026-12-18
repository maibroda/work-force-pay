/**
 * Which personal pay rates are about to end (docs/plans/csv-import-pay-rate-expiry.md, section 4.4; the founder's answers of 2026-12-18).
 *
 * Pure. A person is flagged when one of their pay rates ends on a day inside the period being checked or inside the period after it (the "look-ahead") AND no rate of theirs is in force on the day
 * after it ends. A rate that ended before the period began is not flagged (the person's missing rate is then a finding of its own), and neither is a rate that ends after the look-ahead.
 * It changes no figure and blocks nothing: it only feeds a warning that the run and the People check word the same way (people-check.ts, payRateEndingIssue).
 */
import { isEffective } from "@/lib/dates";

export interface RateWindow {
  employeeId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

const DAY_MS = 86_400_000;

/** The last day of the month AFTER the period (a period is one calendar month): the furthest day an ending is looked for. */
export function lookaheadEnd(year: number, month: number): Date {
  return new Date(Date.UTC(year, month + 1, 0));
}

/** The day after a date, as a date. */
export function dayAfter(d: Date): Date {
  return new Date(d.getTime() + DAY_MS);
}

/**
 * For each person with a rate that is ending soon and not taken over, the day that rate ends (the earliest such day when there is more than one).
 * `rows` are the people's pay rates; the caller reads them from `periodStart` onwards, with every rate that starts no later than the day after the look-ahead.
 */
export function payRatesEnding(rows: RateWindow[], periodStart: Date, lookahead: Date): Map<string, Date> {
  const byPerson = new Map<string, RateWindow[]>();
  for (const r of rows) byPerson.set(r.employeeId, [...(byPerson.get(r.employeeId) ?? []), r]);
  const result = new Map<string, Date>();
  for (const [employeeId, rates] of byPerson) {
    let earliest: Date | null = null;
    for (const r of rates) {
      const end = r.effectiveTo;
      if (!end || end.getTime() < periodStart.getTime() || end.getTime() > lookahead.getTime()) continue;
      const next = dayAfter(end);
      if (rates.some((x) => isEffective(next, x.effectiveFrom, x.effectiveTo))) continue; // another rate takes over: nothing is lost
      if (!earliest || end.getTime() < earliest.getTime()) earliest = end;
    }
    if (earliest) result.set(employeeId, earliest);
  }
  return result;
}
