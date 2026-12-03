/**
 * HR analytics, PIECE A1 (docs/plans/hr-analytics-plan.md; the founder's choices of 2026-12-03): the metric registry and the pure rules behind the executive dashboard's headcount, turnover, workforce cost and revenue cards. Pure: no database, no framework.
 *
 * Every metric has ONE written definition (what it counts, where the figure comes from, what it is divided by, what makes it unreliable), shown with the number. A figure built on missing data is not shown: the card says why. Nothing here claims that a result was
 * caused by anything, and there are no targets yet (they come with piece A7).
 */
import { addDays, d, iso } from "./dates";
import { koboOrZero, roundPlaces, sumKobo, type Kobo } from "./money-exact";

/** Invoices that count as revenue: issued (the invoice proper), partly paid or paid. */
export const REVENUE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "PAID"] as const;

/**
 * The invoiced revenue of some invoices (the caller passes those dated in the month): the subtotal, VAT excluded, of the issued, partly paid and paid ones, added exactly in kobo. No invoice that counts gives no figure, never a zero.
 * The executive dashboard and the productivity page both use this, so a month's revenue is the same number on both.
 */
export function issuedRevenue(invoices: ReadonlyArray<{ status: string; subtotal: unknown }>): Kobo | null {
  const counted = invoices.filter((i) => (REVENUE_STATUSES as readonly string[]).includes(String(i.status)));
  return counted.length ? sumKobo(counted.map((i) => koboOrZero(i.subtotal))) : null;
}

export const METRIC_IDS = ["headcount", "turnover", "workforce-cost", "revenue"] as const;
export type MetricId = (typeof METRIC_IDS)[number];
export type BetterWhen = "higher" | "lower" | "neutral";

export interface MetricDefinition {
  id: MetricId;
  name: string;
  unit: "count" | "percent" | "naira";
  formula: string;
  source: string;
  denominator: string;
  betterWhen: BetterWhen;
  qualityRules: string[];
}

export const METRIC_REGISTRY: Record<MetricId, MetricDefinition> = {
  headcount: {
    id: "headcount",
    name: "Headcount (direct employees)",
    unit: "count",
    formula:
      "The number of employees on the register on the last day of the month, counting permanent, fixed-term, probation and casual employees. Consultants and interns are shown separately and are not counted. An employee with no contract on file has no known type: they are counted, and flagged. A person is counted up to the day before their exit date, as in the Attrition report.",
    source: "The employee register (employment date, exit date, status) and employment contracts (type).",
    denominator: "None: it is a count.",
    betterWhen: "neutral",
    qualityRules: [
      "Employees with no contract on file are counted but flagged: their type is unknown.",
      "Employees marked as having left but with no exit date cannot be placed in time and are not counted.",
      "Outsourced staff cannot be separated: the system has no flag for them yet.",
    ],
  },
  turnover: {
    id: "turnover",
    name: "Staff turnover rate",
    unit: "percent",
    formula:
      "Leavers in the month divided by the average headcount, times 100. Average headcount = (opening + closing) / 2, where opening is the day before the month starts and closing is its last day. Leavers are approved exits of direct employees with a last working day in the month. Voluntary leavers are resignation and retirement; involuntary are termination and absconding; end of contract and death are reported separately. The annualised rate scales the month to a year.",
    source: "Approved exit records, the employee register and employment contracts.",
    denominator: "The average headcount of direct employees in the month.",
    betterWhen: "lower",
    qualityRules: [
      "Leavers with no exit reason recorded are counted and flagged.",
      "Exits still waiting for approval are not counted and are flagged.",
      "With no employees on the register there is no rate.",
    ],
  },
  "workforce-cost": {
    id: "workforce-cost",
    name: "Workforce cost",
    unit: "naira",
    formula:
      "The employer cost of the month's approved, locked or paid payrolls, regular and supplementary: gross earnings plus employer pension plus the employer statutory add-ons already stored (ITF, NSITF, NHF medical and the like). Never employee deductions, loans or net pay. A month with no approved payroll has no figure.",
    source: "The stored totals of the payroll runs.",
    denominator: "None: it is a sum. Cost per head divides it by the average headcount.",
    betterWhen: "neutral",
    qualityRules: [
      "A month with no approved, locked or paid payroll shows no figure, never an estimate.",
      "A payroll that is approved but not yet locked is counted and flagged.",
    ],
  },
  revenue: {
    id: "revenue",
    name: "Invoiced revenue",
    unit: "naira",
    formula:
      "The subtotal, excluding VAT, of client invoices dated in the month that were issued (issued, partly paid or paid). Drafts, invoices waiting for approval and cancelled invoices are not counted. A month with no issued invoice has no figure.",
    source: "Client invoices.",
    denominator: "None: it is a sum.",
    betterWhen: "higher",
    qualityRules: [
      "A company that has never issued an invoice has no revenue figure: invoicing is not tracked.",
      "Drafts and invoices waiting for approval are not counted and are flagged.",
    ],
  },
};

// ───────────────────────────────── months ─────────────────────────────────

/** A month as YYYY-MM, or null when it is not a real one. */
export const parseMonth = (s: string | null | undefined): string | null => (typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : null);

export function monthBounds(m: string): { from: string; to: string } {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, "0")}` };
}

export function previousMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

/** The `n` months ending at `m`, oldest first. */
export function monthsEndingAt(m: string, n: number): string[] {
  const out = [m];
  while (out.length < n) out.unshift(previousMonth(out[0]));
  return out;
}

/** The last COMPLETE month: the current month has no final payroll yet. */
export function defaultMonth(now: Date): string {
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth() + 1;
  return previousMonth(`${y}-${String(mo).padStart(2, "0")}`);
}

// ───────────────────────────────── headcount ─────────────────────────────────

export interface MetricEmployee {
  id: string;
  employmentDate: string;
  exitDate: string | null;
  status: string;
}
export interface MetricContract {
  employeeId: string;
  type: string;
  startDate: string;
  endDate: string | null;
}

/** The statuses of someone who has left (the Attrition report's own list). */
export const GONE_STATUSES = ["EXITED", "TERMINATED", "RESIGNED"] as const;
const SEPARATE_TYPES = ["CONSULTANT", "INTERNSHIP"] as const;

/** The type of contract an employee was on at `date`: the latest that had started and not ended; unknown when there was none. Never guessed. `contracts` are this employee's. */
export function typeOn(contracts: readonly MetricContract[], date: string): string {
  const inForce = contracts.filter((c) => c.startDate <= date && (c.endDate === null || c.endDate >= date)).sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));
  return inForce[0]?.type ?? "UNKNOWN";
}

/** A leaver's type: the contract in force on their last working day, or the day before (a contract can end with the job); unknown when there was none. `contracts` are this employee's. Used by the dashboard and the retention report, so they agree. */
export function leaverTypeOf(contracts: readonly MetricContract[], lastWorkingDay: string): string {
  const onTheDay = typeOn(contracts, lastWorkingDay);
  return onTheDay !== "UNKNOWN" ? onTheDay : typeOn(contracts, iso(addDays(d(lastWorkingDay), -1)));
}

export interface HeadcountOn {
  /** Permanent, fixed-term, probation and casual employees, and those whose type is unknown. */
  direct: number;
  /** Consultants and interns, listed apart. */
  separate: number;
  /** Everyone on the register that day (the Attrition report's own count). */
  all: number;
  /** How many of the direct employees have no contract on file, so no known type. */
  unknownType: number;
}

/** Whether an employee is on the register on `date`: started, and not yet gone (gone ON the exit date, as in the Attrition report). */
export const onRegister = (e: MetricEmployee, date: string): boolean => e.employmentDate <= date && (e.exitDate !== null ? e.exitDate > date : !(GONE_STATUSES as readonly string[]).includes(e.status));

export function headcountOn(employees: readonly MetricEmployee[], contracts: readonly MetricContract[], date: string): HeadcountOn {
  const by = new Map<string, MetricContract[]>();
  for (const c of contracts) by.set(c.employeeId, [...(by.get(c.employeeId) ?? []), c]);
  const out: HeadcountOn = { direct: 0, separate: 0, all: 0, unknownType: 0 };
  for (const e of employees) {
    if (!onRegister(e, date)) continue;
    const type = typeOn(by.get(e.id) ?? [], date);
    out.all += 1;
    if ((SEPARATE_TYPES as readonly string[]).includes(type)) out.separate += 1;
    else {
      out.direct += 1;
      if (type === "UNKNOWN") out.unknownType += 1;
    }
  }
  return out;
}

/** Employees whose status says they have left but who have no exit date: they cannot be placed in time, so no headcount counts them. */
export const statusWithoutExitDate = (employees: readonly MetricEmployee[]): number => employees.filter((e) => e.exitDate === null && (GONE_STATUSES as readonly string[]).includes(e.status)).length;

// ───────────────────────────────── comparison ─────────────────────────────────

export type ChangeStatus = "BETTER" | "WORSE" | "UNCHANGED" | "CHANGED" | "UNKNOWN";

/**
 * This period against the one before: the change, the percentage change, and what it means for a metric where one direction is better. A missing figure on either side gives no comparison; an earlier figure of zero gives no percentage (never infinity). The status says only
 * "better or worse than the previous period", never "on target": there are no targets yet.
 */
export function compareValues(current: number | null, previous: number | null, betterWhen: BetterWhen): { change: number | null; changePct: number | null; status: ChangeStatus } {
  if (current === null || previous === null) return { change: null, changePct: null, status: "UNKNOWN" };
  const change = roundPlaces(current - previous, 2);
  const changePct = previous === 0 ? null : roundPlaces((change / previous) * 100, 1);
  if (change === 0) return { change, changePct, status: "UNCHANGED" };
  if (betterWhen === "neutral") return { change, changePct, status: "CHANGED" };
  const better = betterWhen === "lower" ? change < 0 : change > 0;
  return { change, changePct, status: better ? "BETTER" : "WORSE" };
}

// ───────────────────────────────── the cards ─────────────────────────────────

export interface DataQualityNote {
  level: "WARNING" | "INFO";
  code: string;
  message: string;
}

export interface MetricCard {
  id: MetricId;
  name: string;
  unit: MetricDefinition["unit"];
  /** The month's figure, or null when it cannot be given: then `notAvailable` says why. */
  value: number | null;
  previous: number | null;
  change: number | null;
  changePct: number | null;
  status: ChangeStatus;
  /** The last months, oldest first; a month with no figure is null. */
  trend: Array<{ month: string; value: number | null }>;
  notAvailable: string | null;
  /** Extra lines shown on the card (for example the annualised rate or cost per head). */
  details: Array<{ label: string; value: string }>;
  quality: DataQualityNote[];
}
