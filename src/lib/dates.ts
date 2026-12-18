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

/** What `latestStarting` needs to know about an effective-dated record. `createdAt` and `id` are optional only so older stand-in fixtures still work; stored records always have both. */
export interface StartRow {
  effectiveFrom: Date;
  createdAt?: Date;
  id?: string;
}

/**
 * The ONE rule for which of two records applies when both are in force on a day (docs/plans/unordered-reads-fixes.md, the founder's answer 1, 2026-12-18): the one that STARTED later; if they
 * start on the same day, the one ENTERED later (createdAt); if they were entered at the same moment, the higher id. Negative when `a` applies in preference to `b`. Never depends on the order
 * the database returned the rows in.
 */
export function compareNewestStart(a: StartRow, b: StartRow): number {
  return (
    b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
    (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) ||
    (b.id ?? "").localeCompare(a.id ?? "")
  );
}

/** Of the records in force, the one that applies (see `compareNewestStart`), or null when there are none. Does not change the list it is given. */
export function latestStarting<T extends StartRow>(rows: readonly T[]): T | null {
  return [...rows].sort(compareNewestStart)[0] ?? null;
}

/**
 * The order for a database read that picks "the version in force": the one that started latest, then the one entered last, then the higher id. The same rule as `compareNewestStart`, for Prisma
 * (docs/plans/version-tables-ties.md, the founder's answer 1, 2026-12-18). Use it on every `findFirst` that chooses between versions of a rule or rate.
 */
export function newestStartFirst(): Array<{ effectiveFrom: "desc" } | { createdAt: "desc" } | { id: "desc" }> {
  return [{ effectiveFrom: "desc" }, { createdAt: "desc" }, { id: "desc" }];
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
