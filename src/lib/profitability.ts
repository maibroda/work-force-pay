import { type Kobo, type Rate, MoneyError, mulPct, roundRatio, subKobo, sumKobo } from "@/lib/money-exact";

/**
 * The profitability arithmetic for contracts over a run of months (G6 of the core workflow audit). Pure: no database, no framework.
 *
 * It is the same sum the per-payroll Contract profitability page has always made, kept in whole kobo through lib/money-exact.ts:
 *   gross contribution = revenue - cost (operatives' pay) - other costs (employer pension and the other employer add-ons)
 *   back office charge = the company's back office % of revenue, rounded half up to the kobo ONCE, for one contract in one payroll
 *   net contribution   = gross contribution - back office charge
 * Totals over months or contracts ADD the parts and the charges (never re-round and never average margins), then work the contributions and margins from the sums.
 * A margin is held in HUNDREDTHS OF A PERCENT (1800 is 18.00%) so that no figure here is ever a floating-point percentage of money.
 */

export interface CostParts {
  revenue: Kobo;
  /** Operatives' pay allocated to the contract. */
  cost: Kobo;
  /** Employer pension plus ITF, NSITF, NHF/medical, insurance, uniform and kits, recruitment and training, leave reliever and outsourcing leave allowance. */
  otherCosts: Kobo;
}

export interface ProfitLine extends CostParts {
  backOfficeCharges: Kobo;
  grossContribution: Kobo;
  netContribution: Kobo;
  /** Hundredths of a percent of revenue; null when there is no revenue (a margin of nothing is not zero). */
  grossMarginHundredths: number | null;
  netMarginHundredths: number | null;
}

/** A contribution as hundredths of a percent of revenue, rounded half up once. Null when revenue is not above zero. */
function marginHundredths(contribution: Kobo, revenue: Kobo): number | null {
  if (revenue <= 0) return null;
  return roundRatio(BigInt(contribution) * 10_000n, BigInt(revenue));
}

function fromParts(parts: CostParts, backOfficeCharges: Kobo): ProfitLine {
  const grossContribution = subKobo(subKobo(parts.revenue, parts.cost), parts.otherCosts);
  const netContribution = subKobo(grossContribution, backOfficeCharges);
  return {
    ...parts,
    backOfficeCharges,
    grossContribution,
    netContribution,
    grossMarginHundredths: marginHundredths(grossContribution, parts.revenue),
    netMarginHundredths: marginHundredths(netContribution, parts.revenue),
  };
}

/** One contract in one payroll: the back office charge is the rate on that revenue, rounded half up to the kobo. */
export function profitLine(parts: CostParts, backOfficeRate: Rate): ProfitLine {
  return fromParts(parts, mulPct(parts.revenue, backOfficeRate));
}

/** Lines added together (months of a contract, or contracts in a month): parts and charges are summed exactly, the rest is worked from the sums. */
export function addProfitLines(lines: readonly ProfitLine[]): ProfitLine {
  return fromParts(
    {
      revenue: sumKobo(lines.map((l) => l.revenue)),
      cost: sumKobo(lines.map((l) => l.cost)),
      otherCosts: sumKobo(lines.map((l) => l.otherCosts)),
    },
    sumKobo(lines.map((l) => l.backOfficeCharges)),
  );
}

/**
 * Unprofitable = the net contribution is below the threshold the viewer typed, as a percentage of revenue (0 means "loses money after back office").
 * Compared EXACTLY (net / revenue < threshold, cross-multiplied in whole numbers), so a margin exactly at the threshold is not flagged and nothing is rounded first.
 * With no revenue, a line is unprofitable when it has any cost at all and not when it has nothing.
 */
export function isUnprofitable(line: ProfitLine, thresholdRate: Rate): boolean {
  if (line.revenue <= 0) return line.cost + line.otherCosts > 0;
  // net/revenue < rate / 1,000,000  (a Rate is in ten-thousandths of a percent, and 100% is 1)
  return BigInt(line.netContribution) * 1_000_000n < BigInt(thresholdRate) * BigInt(line.revenue);
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const MAX_MONTHS = 24;

/** "2027-11" as a number of months since year 0, or an error that names the problem. */
function monthIndex(s: string): number {
  const m = MONTH.exec(s);
  if (!m) throw new MoneyError(`"${s}" isn't a month. Use the form 2027-11.`);
  return Number(m[1]) * 12 + (Number(m[2]) - 1);
}

/** The months from one month to another, inclusive, as "YYYY-MM". At most 24, and the first must not be after the last. */
export function monthRange(from: string, to: string): string[] {
  const a = monthIndex(from);
  const b = monthIndex(to);
  if (a > b) throw new MoneyError(`The last month (${to}) is before the first month (${from}). Put the earlier month first.`);
  if (b - a + 1 > MAX_MONTHS) throw new MoneyError(`Choose at most ${MAX_MONTHS} months at a time.`);
  const out: string[] = [];
  for (let i = a; i <= b; i++) out.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  return out;
}

/** The month n months after (or before, if n is negative) a month, as "YYYY-MM". */
export function addMonths(month: string, n: number): string {
  const i = monthIndex(month) + n;
  if (i < 0) throw new MoneyError("That month is before the year 0.");
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** "YYYY-MM" for a payroll period's year and month. */
export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

