/**
 * HR analytics, PIECE A5 (the founder's choices of 2026-12-03): the pure rules behind the productivity page. Pure: no database, no clock (days are plain "YYYY-MM-DD").
 *
 * Seven figures, each with ONE written definition shown with the number: post coverage, shift fulfilment (not available until strengths per shift exist), attendance, absenteeism, overtime hours and two revenue
 * figures (per employee and per deployed operative). A figure built on missing data is not shown: the card says why. Nothing here says why a figure moved: a target says only "meets" or "misses" (the
 * comparison is in `lib/recruitment-metrics.ts`, shared). Nothing here names or identifies a person: everything is a count, a number of hours or a total.
 *
 * Percentages are rounded half up to one decimal with whole-number arithmetic; hours are added in whole hundredths; money is whole kobo, divided once and rounded half up through `money-exact`.
 */
import type { BetterWhen, ChangeStatus, DataQualityNote } from "./hr-metrics";
import { mulDiv, type Kobo } from "./money-exact";
import type { TargetStatus } from "./recruitment-metrics";

export const PRODUCTIVITY_METRIC_IDS = ["post-coverage", "shift-fulfilment", "attendance-rate", "absenteeism-rate", "overtime-hours", "revenue-per-employee", "revenue-per-deployed-operative"] as const;
export type ProductivityMetricId = (typeof PRODUCTIVITY_METRIC_IDS)[number];

export interface ProductivityMetricDefinition {
  id: ProductivityMetricId;
  name: string;
  unit: "percent" | "hours" | "naira";
  formula: string;
  source: string;
  denominator: string;
  betterWhen: BetterWhen;
  qualityRules: string[];
}

export const PRODUCTIVITY_REGISTRY: Record<ProductivityMetricId, ProductivityMetricDefinition> = {
  "post-coverage": {
    id: "post-coverage",
    name: "Post coverage",
    unit: "percent",
    formula:
      "For each site and each day on which attendance was recorded: the operatives present (marked present or late), up to the site's approved strength, over the approved strength. The month's figure adds those across sites and days: operatives covered over operatives required, times 100. Extra people on a day do not make up for a short day.",
    source: "The work register (who was present, at which site, on which day) and each site's approved strength.",
    denominator: "The approved strength of every site and day counted.",
    betterWhen: "higher",
    qualityRules: [
      "A site with no approved strength is left out and counted, because there is nothing to measure it against.",
      "Only days on which attendance was recorded for the site (at least one operative marked present, late or absent) are counted, so a day nobody recorded is neither covered nor uncovered.",
      "The approved strength is the one on the site today: the system keeps no history of it, so an earlier month is measured against today's strength.",
    ],
  },
  "shift-fulfilment": {
    id: "shift-fulfilment",
    name: "Shift fulfilment",
    unit: "percent",
    formula: "Shifts filled over shifts required, per site and day. It cannot be worked out yet: a site has one approved strength, not one for each shift (day, night), so there is nothing to compare a shift's attendance with.",
    source: "The work register by shift, and an approved strength per shift (not yet recorded).",
    denominator: "The approved strength of each shift (not yet recorded).",
    betterWhen: "higher",
    qualityRules: ["Always shown as not available until an approved strength is recorded for each shift."],
  },
  "attendance-rate": {
    id: "attendance-rate",
    name: "Attendance rate",
    unit: "percent",
    formula:
      "Days marked present or late over scheduled days, times 100. A scheduled day is one marked present, late, absent or on approved leave; a day off or a suspension is not scheduled. Late counts as attended, and approved leave stays in the days scheduled.",
    source: "The work register.",
    denominator: "Scheduled days: present, late, absent and leave.",
    betterWhen: "higher",
    qualityRules: ["A month with no scheduled day has no figure.", "Days nobody recorded in the register are not counted at all."],
  },
  "absenteeism-rate": {
    id: "absenteeism-rate",
    name: "Absenteeism rate",
    unit: "percent",
    formula: "Days marked absent over scheduled days, times 100. A scheduled day is one marked present, late, absent or on approved leave; a day off or a suspension is not scheduled. Approved leave is not absence.",
    source: "The work register.",
    denominator: "Scheduled days: present, late, absent and leave.",
    betterWhen: "lower",
    qualityRules: [
      "A month with no scheduled day has no figure.",
      "Days nobody recorded in the register are not counted at all.",
      "How many absent days fall inside an approved sick spell is shown only to people who may see sickness records, and the viewing is logged.",
    ],
  },
  "overtime-hours": {
    id: "overtime-hours",
    name: "Overtime hours",
    unit: "hours",
    formula:
      "The hours on overtime records that are approved or already paid, dated in the month, added exactly. Shown as total hours and as hours per deployed operative: the total over the average of the number of employees with an active deployment on the first and last day of the month.",
    source: "Overtime records (approved or processed) and deployments.",
    denominator: "For the per-operative figure: the average number of employees deployed at the start and end of the month.",
    betterWhen: "neutral",
    qualityRules: [
      "Overtime still waiting for approval is not counted, and the card says how many records are waiting.",
      "More or less overtime is not better or worse by itself, so it has no target.",
      "A month with nobody deployed has the total but no per-operative figure.",
    ],
  },
  "revenue-per-employee": {
    id: "revenue-per-employee",
    name: "Revenue per employee",
    unit: "naira",
    formula:
      "The month's invoiced revenue (issued, partly paid and paid invoices, before VAT, by invoice date) over the average direct headcount, that is, the average of the headcount on the day before the month and on its last day. Company-wide, all contracts. Consultants and interns are not in the headcount.",
    source: "Client invoices and the employee register.",
    denominator: "The average direct headcount of the month.",
    betterWhen: "higher",
    qualityRules: ["A month with no issued invoice has no figure.", "A month with nobody on the register at either end has no figure.", "Revenue is by invoice date, not by the month the work was done."],
  },
  "revenue-per-deployed-operative": {
    id: "revenue-per-deployed-operative",
    name: "Revenue per deployed operative",
    unit: "naira",
    formula:
      "The month's invoiced revenue (as above) over the average number of employees with an active deployment on the day before the month and on its last day. Company-wide, all contracts.",
    source: "Client invoices and deployments.",
    denominator: "The average number of employees with an active deployment.",
    betterWhen: "higher",
    qualityRules: ["A month with no issued invoice has no figure.", "A month with nobody deployed at either end has no figure.", "Revenue is by invoice date, not by the month the work was done."],
  },
};

// ───────────────────────────────── percentages ─────────────────────────────────

/** A share to one decimal, rounded half up with whole-number arithmetic. Nothing to divide by gives no figure, never a zero. */
export function pct1(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.floor((numerator * 2000 + denominator) / (2 * denominator)) / 10;
}

// ───────────────────────────────── the register ─────────────────────────────────

export interface RegisterTotals {
  present: number;
  late: number;
  absent: number;
  leave: number;
  /** Scheduled days: present, late, absent and leave. A day off or a suspension is not scheduled. */
  scheduled: number;
}

/** Adds up register rows by status. A status that is not known is not counted, so a new one never slips into the denominator unseen. */
export function registerTotals(rows: ReadonlyArray<{ status: string; count: number }>): RegisterTotals {
  const t = { present: 0, late: 0, absent: 0, leave: 0, scheduled: 0 };
  for (const r of rows) {
    if (r.status === "PRESENT") t.present += r.count;
    else if (r.status === "LATE") t.late += r.count;
    else if (r.status === "ABSENT") t.absent += r.count;
    else if (r.status === "LEAVE") t.leave += r.count;
  }
  t.scheduled = t.present + t.late + t.absent + t.leave;
  return t;
}

export const absenteeismRate = (t: RegisterTotals): number | null => pct1(t.absent, t.scheduled);
export const attendanceRate = (t: RegisterTotals): number | null => pct1(t.present + t.late, t.scheduled);

/** How many of the absent days fall inside an approved sick spell of the same person (the spell's first and last day included). A day is counted once, however many spells cover it. */
export function absentDaysInSpells(absent: ReadonlyArray<{ employeeId: string; date: string }>, spells: ReadonlyArray<{ employeeId: string; startDate: string; endDate: string }>): number {
  const by = new Map<string, Array<{ startDate: string; endDate: string }>>();
  for (const s of spells) by.set(s.employeeId, [...(by.get(s.employeeId) ?? []), s]);
  return absent.filter((a) => (by.get(a.employeeId) ?? []).some((s) => s.startDate <= a.date && a.date <= s.endDate)).length;
}

// ───────────────────────────────── post coverage ─────────────────────────────────

export interface CoverageDay {
  beatId: string;
  date: string;
  /** Operatives present or late at the site that day. */
  present: number;
  /** The site's approved strength, or null when none is recorded. */
  strength: number | null;
}

export interface PostCoverage {
  covered: number;
  required: number;
  rate: number | null;
  /** Sites that were measured. */
  sitesUsed: number;
  /** Sites with attendance but no approved strength, left out. */
  sitesLeftOut: number;
  /** Site-days measured. */
  siteDays: number;
}

/** Per site and day, the operatives present up to the approved strength, over the approved strength; added across sites and days. A site with no approved strength is left out and counted. */
export function postCoverage(days: readonly CoverageDay[]): PostCoverage {
  let covered = 0;
  let required = 0;
  let siteDays = 0;
  const used = new Set<string>();
  const left = new Set<string>();
  for (const day of days) {
    if (day.strength === null || day.strength <= 0) {
      left.add(day.beatId);
      continue;
    }
    covered += Math.min(day.present, day.strength);
    required += day.strength;
    siteDays += 1;
    used.add(day.beatId);
  }
  return { covered, required, rate: pct1(covered, required), sitesUsed: used.size, sitesLeftOut: left.size, siteDays };
}

// ───────────────────────────────── overtime ─────────────────────────────────

/** A decimal text such as "1.15" as whole hundredths, without floating point. Anything with more than two decimals is rounded half up. */
function hundredths(text: string): number {
  const t = String(text).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) throw new Error(`Not a number of hours: ${t}`);
  const frac = (m[3] ?? "").padEnd(3, "0");
  const whole = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  return m[1] === "-" ? -whole : whole;
}

export interface OvertimeSummary {
  records: number;
  totalHours: number;
  /** The hours over the average number deployed, to two decimals half up; none when nobody was deployed. */
  perOperative: number | null;
}

/** Overtime hours added exactly (hours text from the database), and per deployed operative over the average of the opening and closing number deployed. */
export function overtimeSummary(hours: readonly string[], deployedOpening: number, deployedClosing: number): OvertimeSummary {
  const total = hours.reduce((a, h) => a + hundredths(h), 0);
  const heads = deployedOpening + deployedClosing; // twice the average
  // total / (heads / 2) = 2 * total / heads, in hundredths, rounded half up
  const per = heads <= 0 ? null : Math.floor((4 * total + heads) / (2 * heads)) / 100;
  return { records: hours.length, totalHours: total / 100, perOperative: per };
}

// ───────────────────────────────── revenue per head ─────────────────────────────────

/** The revenue over the average of the opening and closing counts, in whole kobo, rounded half up once. Nobody at either end gives no figure. */
export function revenuePerHead(revenue: Kobo, opening: number, closing: number): Kobo | null {
  const heads = opening + closing;
  return heads <= 0 ? null : mulDiv(revenue, 2, heads);
}

// ───────────────────────────────── the cards ─────────────────────────────────

export interface ProductivityCard {
  id: ProductivityMetricId;
  name: string;
  unit: "percent" | "hours" | "naira";
  value: number | null;
  previous: number | null;
  change: number | null;
  changePct: number | null;
  status: ChangeStatus;
  trend: Array<{ month: string; value: number | null }>;
  /** The target in force on the last day of the month, or null. */
  target: number | null;
  targetStatus: TargetStatus;
  notAvailable: string | null;
  details: Array<{ label: string; value: string }>;
  quality: DataQualityNote[];
}
