/** Date helpers. All business dates are handled as UTC midnight to match Postgres DATE columns. */
export function d(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
}

export function iso(date: Date | string | null | undefined): string {
  if (!date) return "";
  const x = typeof date === "string" ? new Date(date) : date;
  return x.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  const x = new Date(date.getTime());
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthStart(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, 1));
}

export function monthEnd(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, daysInMonth(year, month)));
}

export function eachDay(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let x = new Date(from.getTime()); x <= to; x = addDays(x, 1)) out.push(new Date(x.getTime()));
  return out;
}

/** Inclusive overlap test for effective-dated records (null end = open-ended). */
export function isEffective(date: Date, from: Date, to?: Date | null): boolean {
  return from.getTime() <= date.getTime() && (!to || to.getTime() >= date.getTime());
}

/**
 * THE rule for "which one applies" when effective-dated records can start on the same day (a contract rate, a person's own pay rate, a salary override): the later START wins; on the same start the one
 * ENTERED LAST wins (createdAt); on the same moment the higher id wins. Never the order the database happened to return the rows in (docs/plans/unordered-reads-fixes.md). A row with no entry time counts
 * as entered at the earliest possible moment. Newest first, so the first of a sorted list is the one that applies.
 */
export function compareLatestStarting(
  a: { id: string; effectiveFrom: Date; createdAt?: Date | null },
  b: { id: string; effectiveFrom: Date; createdAt?: Date | null },
): number {
  return (
    b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
    (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

/** The record that applies among several that are all in force: see compareLatestStarting. Null for none. The list is not changed. */
export function latestStarting<T extends { id: string; effectiveFrom: Date; createdAt?: Date | null }>(rows: readonly T[]): T | null {
  let best: T | null = null;
  for (const r of rows) if (best === null || compareLatestStarting(r, best) < 0) best = r;
  return best;
}

export function fmtDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  const x = typeof date === "string" ? new Date(date) : date;
  return x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function fmtShort(date: Date | string): string {
  const x = typeof date === "string" ? new Date(date) : date;
  return x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function periodName(year: number, month: number): string {
  return `${MONTHS[month - 1]} ${year}`;
}
