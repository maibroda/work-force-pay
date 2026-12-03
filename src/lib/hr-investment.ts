/**
 * HR analytics, PIECE A6 (the founder's choices of 2026-12-03): the pure rules behind the workforce cost and HR investment page. Pure: no database, no clock (days are plain "YYYY-MM-DD").
 *
 * HR investment is the benefit costs HR records (health cover, group life, welfare support, wellness, staff events, other: company-wide, no person named), plus the approved training costs, plus the recruitment
 * costs. Salaries and statutory pay are NOT in it: they stay in workforce cost. An HR initiative is measured by a figure the system already works out (one of the analytics figures), with a baseline frozen when it
 * is created and a target; the page shows the figures side by side and proves nothing about cause. Money is whole kobo, divided once and rounded half up through `money-exact`.
 */
import { compareValues, METRIC_REGISTRY, previousMonth, type BetterWhen, type ChangeStatus, type DataQualityNote } from "./hr-metrics";
import { mulDiv, type Kobo } from "./money-exact";
import { PRODUCTIVITY_REGISTRY } from "./productivity-metrics";
import { RECRUITMENT_REGISTRY, targetStatus, type TargetStatus } from "./recruitment-metrics";

export const HR_INVESTMENT_METRIC_IDS = ["hr-investment", "hr-investment-per-employee", "hr-investment-share"] as const;
export type HrInvestmentMetricId = (typeof HR_INVESTMENT_METRIC_IDS)[number];

export interface HrInvestmentMetricDefinition {
  id: HrInvestmentMetricId;
  name: string;
  unit: "naira" | "percent";
  formula: string;
  source: string;
  denominator: string;
  betterWhen: BetterWhen;
  qualityRules: string[];
}

export const HR_INVESTMENT_REGISTRY: Record<HrInvestmentMetricId, HrInvestmentMetricDefinition> = {
  "hr-investment": {
    id: "hr-investment",
    name: "HR investment",
    unit: "naira",
    formula:
      "The benefit and welfare costs HR recorded with a date in the month (health cover, group life, welfare support, wellness, staff events, other), plus the approved training costs of the training sessions held in the month, plus the recruitment costs recorded with a date in the month. Voided lines are not counted. Salaries, statutory pay and employer pension are NOT counted: they are workforce cost.",
    source: "Benefit cost lines (entered by HR), training cost lines (approved only, by the date of the session) and recruitment cost lines (A4).",
    denominator: "Not divided: a total.",
    betterWhen: "neutral",
    qualityRules: [
      "A month with nothing recorded in any of the three has no figure: it is not shown as zero, because the costs may simply not have been entered.",
      "Training cost still waiting for approval is not counted, and the card says how much.",
      "Spending more or less is not better or worse by itself, so it has no target.",
    ],
  },
  "hr-investment-per-employee": {
    id: "hr-investment-per-employee",
    name: "HR investment per employee",
    unit: "naira",
    formula: "The month's HR investment over the average direct headcount, that is, the average of the headcount on the day before the month and on its last day. Consultants and interns are not in the headcount.",
    source: "The HR investment total and the employee register.",
    denominator: "The average direct headcount of the month.",
    betterWhen: "neutral",
    qualityRules: ["A month with no HR investment figure has no figure.", "A month with nobody on the register at either end has no figure."],
  },
  "hr-investment-share": {
    id: "hr-investment-share",
    name: "HR investment as a share of workforce cost",
    unit: "percent",
    formula: "The month's HR investment over the month's workforce cost (the Executive dashboard's figure: the employer cost of approved, locked and paid payroll runs), times 100, to one decimal.",
    source: "The HR investment total and the stored payroll runs.",
    denominator: "The month's workforce cost.",
    betterWhen: "neutral",
    qualityRules: ["A month with no HR investment figure or no workforce cost has no figure.", "Investment and payroll are dated differently (a cost by its own date, payroll by its period), so one month can look high or low."],
  },
};

// ───────────────────────────────── benefit cost categories ─────────────────────────────────

export const BENEFIT_CATEGORIES = ["HEALTH_COVER", "GROUP_LIFE", "WELFARE_SUPPORT", "WELLNESS", "STAFF_EVENTS", "OTHER"] as const;
export type BenefitCategory = (typeof BENEFIT_CATEGORIES)[number];
export const BENEFIT_CATEGORY_LABELS: Record<BenefitCategory, string> = {
  HEALTH_COVER: "Health cover (HMO)",
  GROUP_LIFE: "Group life cover",
  WELFARE_SUPPORT: "Welfare support",
  WELLNESS: "Wellness programme",
  STAFF_EVENTS: "Staff events",
  OTHER: "Other",
};

// ───────────────────────────────── totals ─────────────────────────────────

/** The three sources of HR investment for a month; null means nothing was recorded in that source. */
export interface InvestmentParts {
  benefits: Kobo | null;
  training: Kobo | null;
  recruitment: Kobo | null;
}

/** The sources added exactly in kobo. A source with nothing recorded adds nothing; nothing at all gives no figure, never a zero. A recorded zero is a figure. */
export function investmentTotal(p: InvestmentParts): Kobo | null {
  const parts = [p.benefits, p.training, p.recruitment].filter((x): x is Kobo => x !== null);
  if (parts.length === 0) return null;
  return parts.reduce((a, b) => (a + b) as Kobo, 0 as Kobo);
}

/** The investment over the average of the opening and closing headcount, in whole kobo, rounded half up once. Nobody at either end gives no figure. */
export function investmentPerHead(total: Kobo, opening: number, closing: number): Kobo | null {
  const heads = opening + closing;
  return heads <= 0 ? null : mulDiv(total, 2, heads);
}

/** The investment as a percentage of workforce cost, to one decimal, rounded half up, in whole-number arithmetic (BigInt, so a very large amount loses no kobo). No cost to divide by gives no figure. */
export function investmentShare(investment: Kobo, cost: Kobo): number | null {
  if (cost <= 0) return null;
  const c = BigInt(cost);
  return Number((BigInt(investment) * 2000n + c) / (2n * c)) / 10;
}

// ───────────────────────────────── initiatives ─────────────────────────────────

export interface InitiativeMetric {
  id: string;
  name: string;
  unit: "percent" | "naira" | "days";
  betterWhen: "higher" | "lower";
  /** Which report works the figure out. */
  source: "executive" | "recruitment" | "productivity";
}

/**
 * The figures an initiative can be measured by: the analytics figures that have a better direction and can be worked out, from the Executive dashboard, the recruitment page and the productivity page. Neutral figures
 * (headcount, workforce cost, overtime), shift fulfilment (not available yet) and the HR investment figures themselves are left out: an initiative needs a direction to be "better" or "worse" in.
 */
export const INITIATIVE_METRICS: readonly InitiativeMetric[] = [
  ...Object.values(METRIC_REGISTRY).map((m) => ({ id: m.id as string, name: m.name, unit: m.unit as string, betterWhen: m.betterWhen, source: "executive" as const })),
  ...Object.values(RECRUITMENT_REGISTRY).map((m) => ({ id: m.id as string, name: m.name, unit: m.unit as string, betterWhen: m.betterWhen, source: "recruitment" as const })),
  ...Object.values(PRODUCTIVITY_REGISTRY).map((m) => ({ id: m.id as string, name: m.name, unit: m.unit as string, betterWhen: m.betterWhen, source: "productivity" as const })),
]
  .filter((m) => m.betterWhen !== "neutral" && m.id !== "shift-fulfilment" && ["percent", "naira", "days"].includes(m.unit))
  .map((m) => m as InitiativeMetric);

/** The month before the month a day falls in: the baseline month of an initiative that starts on that day. */
export function baselineMonthFor(startDate: string): string {
  return previousMonth(startDate.slice(0, 7));
}

/** An initiative may start any day up to the end of the current month, so its baseline month (the month before) is always a complete one. */
export function startAllowed(startDate: string, today: string): boolean {
  return startDate.slice(0, 7) <= today.slice(0, 7);
}

export interface InitiativeProgress {
  /** The figure now less the baseline; null when either is missing. */
  movement: number | null;
  movementStatus: ChangeStatus;
  targetStatus: TargetStatus;
}

/**
 * How an initiative's figure stands: against its frozen baseline and against its target, in the figure's own direction. It says "better", "worse", "meets" or "misses", and nothing about why: showing figures side by
 * side proves nothing about cause.
 */
export function initiativeProgress(p: { baseline: number | null; actual: number | null; target: number; betterWhen: "higher" | "lower" }): InitiativeProgress {
  const cmp = compareValues(p.actual, p.baseline, p.betterWhen);
  return { movement: cmp.change, movementStatus: cmp.status, targetStatus: targetStatus(p.actual, p.target, p.betterWhen) };
}

export const NO_CAUSE_NOTE = "These figures are shown side by side. They are no proof of cause: other things change a figure besides an initiative, and this page does not say what moved it.";

/** A target number: positive, at most two decimals, and no more than 100 for a percentage. Returns the text to store, or the reason it is refused. */
export function parseTargetValue(raw: string | number, unit: "percent" | "naira" | "days"): { text: string } | { error: string } {
  const text = String(raw).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { error: "A target must be a positive number with at most two decimal places." };
  const n = Number(text);
  if (n <= 0) return { error: "A target must be above zero." };
  if (unit === "percent" && n > 100) return { error: "A percentage target can't be more than 100." };
  return { text };
}

// ───────────────────────────────── the cards ─────────────────────────────────

export interface HrInvestmentCard {
  id: HrInvestmentMetricId;
  name: string;
  unit: "naira" | "percent";
  value: number | null;
  previous: number | null;
  change: number | null;
  changePct: number | null;
  status: ChangeStatus;
  trend: Array<{ month: string; value: number | null }>;
  notAvailable: string | null;
  details: Array<{ label: string; value: string }>;
  quality: DataQualityNote[];
}
