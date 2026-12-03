/**
 * HR analytics, PIECE A4 (the founder's choices of 2026-12-03): the pure rules behind the recruitment page. Pure: no database, no clock (days are plain "YYYY-MM-DD").
 *
 * Four metrics, each with ONE written definition shown with the number: time to fill (requisition approved to offer accepted), time to hire (candidate applied to offer accepted), cost per hire
 * (the month's recorded cash costs divided by the month's hires; staff time and salaries are not counted) and the offer acceptance rate. Also the funnel, the ageing bands and the targets. A figure
 * built on missing data is not shown: the card says why. Nothing here says why a figure moved: a target says only "meets" or "misses".
 */
import { d } from "./dates";
import type { BetterWhen, ChangeStatus, DataQualityNote } from "./hr-metrics";
import { mulDiv, type Kobo } from "./money-exact";

export const RECRUITMENT_METRIC_IDS = ["time-to-fill", "time-to-hire", "cost-per-hire", "offer-acceptance-rate"] as const;
export type RecruitmentMetricId = (typeof RECRUITMENT_METRIC_IDS)[number];

export interface RecruitmentMetricDefinition {
  id: RecruitmentMetricId;
  name: string;
  unit: "days" | "naira" | "percent";
  formula: string;
  source: string;
  denominator: string;
  betterWhen: BetterWhen;
  qualityRules: string[];
}

export const RECRUITMENT_REGISTRY: Record<RecruitmentMetricId, RecruitmentMetricDefinition> = {
  "time-to-fill": {
    id: "time-to-fill",
    name: "Time to fill",
    unit: "days",
    formula:
      "For each offer accepted in the month: the days from the day its requisition was approved to the day the offer was accepted. The headline is the average of those; the median is shown beside it. An offer belongs to the month of the day it was accepted.",
    source: "Requisitions (approval date) and offers (the 'accepted on' day).",
    denominator: "The number of offers accepted in the month.",
    betterWhen: "lower",
    qualityRules: [
      "A month with no offer accepted has no figure.",
      "An offer accepted before the 'accepted on' day existed uses the day its answer was recorded, and is flagged.",
      "A duration that comes out negative (the dates are out of order) is left out and flagged.",
    ],
  },
  "time-to-hire": {
    id: "time-to-hire",
    name: "Time to hire",
    unit: "days",
    formula:
      "For each offer accepted in the month: the days from the day the candidate applied to the day the offer was accepted. The headline is the average of those; the median is shown beside it. An offer belongs to the month of the day it was accepted.",
    source: "Candidates (the day they were added) and offers (the 'accepted on' day).",
    denominator: "The number of offers accepted in the month.",
    betterWhen: "lower",
    qualityRules: [
      "A month with no offer accepted has no figure.",
      "An offer accepted before the 'accepted on' day existed uses the day its answer was recorded, and is flagged.",
      "A duration that comes out negative (the dates are out of order) is left out and flagged.",
    ],
  },
  "cost-per-hire": {
    id: "cost-per-hire",
    name: "Cost per hire",
    unit: "naira",
    formula:
      "The recruitment costs recorded with a date in the month (agency fees, adverts, tests, vetting checks, referral bonuses, travel and the like) divided by the number of people hired who start work in the month. Staff time and salaries are NOT counted, and a voided cost line is not counted. Internal moves are not hires.",
    source: "Recruitment cost lines (entered by HR against a requisition) and the start dates of hired candidates.",
    denominator: "The number of people hired who start in the month.",
    betterWhen: "lower",
    qualityRules: [
      "A month with no cost line recorded has no figure: it is not shown as zero, because the costs may simply not have been entered.",
      "A month with no hire has no figure: the cost is shown, but cannot be divided.",
    ],
  },
  "offer-acceptance-rate": {
    id: "offer-acceptance-rate",
    name: "Offer acceptance rate",
    unit: "percent",
    formula:
      "Offers accepted divided by offers accepted plus offers declined, times 100, for the answers given in the month (an acceptance by its 'accepted on' day, a decline by the day it was recorded). Offers withdrawn, expired or still waiting for an answer are not counted.",
    source: "Offers: their status, the 'accepted on' day, and the day a decline was recorded.",
    denominator: "Offers accepted plus offers declined in the month.",
    betterWhen: "higher",
    qualityRules: ["A month with no answered offer has no figure."],
  },
};

// ───────────────────────────────── durations ─────────────────────────────────

/** The whole days from one day to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((d(to).getTime() - d(from).getTime()) / 86_400_000);
}

export interface DaysSummary {
  /** How many durations were used. */
  count: number;
  /** How many were left out because they were negative (dates out of order). */
  ignored: number;
  average: number | null;
  median: number | null;
}

/** The average and the median of some durations in days, to one decimal, rounded half up (whole-number arithmetic, no floating point). Nothing to measure gives no figure, never a zero. */
export function summariseDays(days: readonly number[]): DaysSummary {
  const used = days.filter((x) => x >= 0).sort((a, b) => a - b);
  const ignored = days.length - used.length;
  const n = used.length;
  if (n === 0) return { count: 0, ignored, average: null, median: null };
  const sum = used.reduce((a, b) => a + b, 0);
  const average = Math.floor((sum * 20 + n) / (2 * n)) / 10;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? used[mid] : (used[mid - 1] + used[mid]) / 2;
  return { count: n, ignored, average, median };
}

/** Accepted over accepted plus declined, to one decimal, rounded half up. No answered offer gives no figure. */
export function acceptanceRate(accepted: number, declined: number): number | null {
  const n = accepted + declined;
  return n === 0 ? null : Math.floor((accepted * 2000 + n) / (2 * n)) / 10;
}

/** The recorded cost divided by the hires, in whole kobo, rounded half up once. No hire gives no figure. */
export function costPerHire(cost: Kobo, hires: number): Kobo | null {
  return hires <= 0 ? null : mulDiv(cost, 1, hires);
}

// ───────────────────────────────── targets ─────────────────────────────────

export type TargetStatus = "MEETS" | "MISSES" | "NO_TARGET" | "UNKNOWN";

/** Whether a figure meets its target. It says only that, never why. No target is "no target"; a target with no figure is unknown. */
export function targetStatus(value: number | null, target: number | null, betterWhen: BetterWhen): TargetStatus {
  if (target === null || betterWhen === "neutral") return "NO_TARGET";
  if (value === null) return "UNKNOWN";
  const meets = betterWhen === "lower" ? value <= target : value >= target;
  return meets ? "MEETS" : "MISSES";
}

/** The target in force on a day: the latest one that has started by then; none before the first. */
export function currentTarget(history: ReadonlyArray<{ effectiveFrom: string; value: number }>, on: string): number | null {
  const started = history.filter((t) => t.effectiveFrom <= on).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : 0));
  return started[0]?.value ?? null;
}

// ───────────────────────────────── funnel ─────────────────────────────────

export const FUNNEL_STEPS = [
  { key: "applied", label: "Applied" },
  { key: "interviewed", label: "Interviewed" },
  { key: "offered", label: "Offer sent" },
  { key: "accepted", label: "Offer accepted" },
  { key: "hired", label: "Hired" },
] as const;

export interface FunnelCandidate {
  stage: string;
  /** At least one interview has been scheduled. */
  hasInterview: boolean;
  /** An offer was sent to them. */
  offerSent: boolean;
  /** An offer to them was accepted. */
  offerAccepted: boolean;
}

/**
 * How far a candidate got: 0 applied, 1 interviewed, 2 offer sent, 3 offer accepted, 4 hired. A candidate's stage is overwritten as they move (the system keeps no history of it), so this is the furthest step
 * their records show: an interview, an offer, an accepted offer, or their stage now. Someone at a step has been through every step before it, so a step never has more people than the one before.
 */
export function funnelLevel(c: FunnelCandidate): number {
  if (c.stage === "HIRED") return 4;
  if (c.offerAccepted) return 3;
  if (c.offerSent || c.stage === "OFFER") return 2;
  if (c.hasInterview || c.stage === "INTERVIEW" || c.stage === "ASSESSMENT") return 1;
  return 0;
}

export function funnelStages(candidates: readonly FunnelCandidate[]): Array<{ key: (typeof FUNNEL_STEPS)[number]["key"]; label: string; count: number }> {
  const levels = candidates.map(funnelLevel);
  return FUNNEL_STEPS.map((s, i) => ({ key: s.key, label: s.label, count: levels.filter((l) => l >= i).length }));
}

// ───────────────────────────────── ageing ─────────────────────────────────

export const AGE_BANDS = ["0 to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export function ageBand(days: number): AgeBand {
  if (days <= 30) return AGE_BANDS[0];
  if (days <= 60) return AGE_BANDS[1];
  if (days <= 90) return AGE_BANDS[2];
  return AGE_BANDS[3];
}

// ───────────────────────────────── cost lines ─────────────────────────────────

export const COST_CATEGORIES = ["AGENCY_FEE", "JOB_ADVERT", "ASSESSMENT", "VETTING_CHECK", "REFERRAL_BONUS", "TRAVEL_RELOCATION", "OTHER"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  AGENCY_FEE: "Agency fee",
  JOB_ADVERT: "Job advert or job board",
  ASSESSMENT: "Assessment or test",
  VETTING_CHECK: "Background or vetting check",
  REFERRAL_BONUS: "Referral bonus",
  TRAVEL_RELOCATION: "Travel or relocation",
  OTHER: "Other",
};

// ───────────────────────────────── the cards ─────────────────────────────────

export interface RecruitmentCard {
  id: RecruitmentMetricId;
  name: string;
  unit: "days" | "naira" | "percent";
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
