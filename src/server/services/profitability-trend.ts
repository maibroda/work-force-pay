import type { Ctx } from "@/lib/auth/context";
import { MoneyError, asKobo, koboOrZero, pctToRate, sumKobo, type Kobo, type Rate } from "@/lib/money-exact";
import { addMonths, addProfitLines, isUnprofitable, monthKey, monthRange, profitLine, type CostParts, type ProfitLine } from "@/lib/profitability";
import { BusinessError, db } from "./_base";
import { payrollRuleFor } from "./statutory";
import { runStatusesFrom } from "@/lib/run-status";

/**
 * PROFITABILITY BY MONTH, SITE AND TREND (G6 of the core workflow audit). READ ONLY: it writes nothing, not even an audit entry, and it changes no pay.
 *
 * Which payrolls count: every payroll that is LOCKED or PAID, whatever its type (a supplementary payroll's billing and pay are part of the month it belongs to). A payroll
 * that is still a draft, calculated, awaiting approval, approved or superseded is left out, the same rule invoices, bank files and the ledger use, so a recalculation can
 * never change a figure here. Which month: the month of the payroll period.
 *
 * Which figures: exactly those of the per-payroll Contract profitability page (reports.ts, contractProfitability), added up:
 *   revenue = what the client is billed (allocation clientBilling); cost = operatives' pay (grossAmount);
 *   other costs = employer pension, ITF, NSITF, NHF/medical, insurance, uniform and kits, recruitment and training, leave reliever, outsourcing leave allowance;
 *   back office = the company's back office % (effective on the period's last day) of the revenue, rounded half up once per contract per payroll.
 * Everything is added in whole kobo through lib/money-exact.ts (see lib/profitability.ts).
 *
 * Sites: a contract's revenue, pay and other costs split by site. Back office is a charge at contract level, so a site shows GROSS contribution only, and the sites add up
 * exactly to the contract's gross contribution. A site filter counts only that site's rows (the back office charge is then the same % of that site's revenue).
 *
 * "Unprofitable": the contract's NET margin over the months shown is below the threshold the viewer types (default 0: it loses money after back office). The threshold is a
 * viewing choice, not a stored setting, and nothing is decided by it.
 */

export interface TrendOptions {
  /** First month, "YYYY-MM". */
  from: string;
  /** Last month, "YYYY-MM". At most 24 months from the first. */
  to: string;
  contractId?: string;
  /** A site (beat). */
  beatId?: string;
  /** Percent of revenue, 0 to 100, at most four decimals. Default "0". */
  thresholdPct?: string;
}

export interface SiteLine {
  beatId: string | null;
  beatName: string;
  revenue: Kobo;
  cost: Kobo;
  otherCosts: Kobo;
  grossContribution: Kobo;
  grossMarginHundredths: number | null;
}

export interface TrendContract {
  contractId: string;
  contractNumber: string;
  contractName: string;
  clientName: string;
  businessLine: string;
  /** One line for every month asked for (a month with nothing is a line of zeros). */
  byMonth: Record<string, ProfitLine>;
  total: ProfitLine;
  /** Months in which this contract's net margin was below the threshold. */
  unprofitableMonths: string[];
  /** Net margin over all the months shown is below the threshold. */
  unprofitable: boolean;
  sites: SiteLine[];
}

export interface TrendResult {
  months: string[];
  contracts: TrendContract[];
  monthTotals: Record<string, ProfitLine>;
  total: ProfitLine;
  thresholdPct: string;
  unprofitableCount: number;
  /** How many locked or paid payrolls were read. */
  runsIncluded: number;
  /** Months with no locked or paid payroll at all (not "a month with zero revenue"). */
  monthsWithoutPayroll: string[];
}

const ZERO = asKobo(0);
const OTHER_COST_FIELDS = ["employerPension", "itf", "nsitf", "nhfMedical", "insurance", "uniformKits", "recruitmentTraining", "leaveReliever", "outsourcingLeaveAllowance"] as const;
const MAX_THRESHOLD: Rate = pctToRate("100");

function thresholdOf(text: string | undefined): { text: string; rate: Rate } {
  const t = (text ?? "").trim() || "0";
  let rate: Rate;
  try {
    rate = pctToRate(t);
  } catch (e) {
    if (e instanceof MoneyError) throw new BusinessError(`The threshold "${t}" isn't a percentage from 0 to 100 (at most four decimal places).`);
    throw e;
  }
  if (rate > MAX_THRESHOLD) throw new BusinessError("The threshold must be from 0 to 100 percent.");
  return { text: t, rate };
}

function monthsOf(from: string, to: string): string[] {
  try {
    return monthRange(from, to);
  } catch (e) {
    if (e instanceof MoneyError) throw new BusinessError(e.message);
    throw e;
  }
}

/**
 * The months the page opens on: the six months ending with the latest locked or paid payroll (or, if there is none yet, with this month). Read only.
 */
export async function defaultTrendRange(ctx: Ctx, today: Date = new Date()): Promise<{ from: string; to: string }> {
  const latest = await db.payrollRun.findFirst({
    where: { organizationId: ctx.orgId, status: { in: runStatusesFrom("LOCKED") } },
    orderBy: [{ period: { year: "desc" } }, { period: { month: "desc" } }],
    select: { period: { select: { year: true, month: true } } },
  });
  const to = latest ? monthKey(latest.period.year, latest.period.month) : monthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
  return { from: addMonths(to, -5), to };
}

const noActivity = (l: ProfitLine) => l.revenue === 0 && l.cost + l.otherCosts === 0;

export async function profitabilityTrend(ctx: Ctx, opts: TrendOptions): Promise<TrendResult> {
  const months = monthsOf(opts.from, opts.to);
  const threshold = thresholdOf(opts.thresholdPct);
  const wanted = new Set(months);
  const zeroLine = profitLine({ revenue: ZERO, cost: ZERO, otherCosts: ZERO }, pctToRate("0"));

  // 1. the payrolls that count: locked or paid, in the months asked for, in this company
  const years = months.map((m) => Number(m.slice(0, 4)));
  const runs = (
    await db.payrollRun.findMany({
      where: { organizationId: ctx.orgId, status: { in: runStatusesFrom("LOCKED") }, period: { year: { gte: Math.min(...years), lte: Math.max(...years) } } },
      select: { id: true, period: { select: { year: true, month: true, endDate: true } } },
    })
  ).filter((r) => wanted.has(monthKey(r.period.year, r.period.month)));
  const runInfo = new Map(runs.map((r) => [r.id, { month: monthKey(r.period.year, r.period.month), endDate: r.period.endDate }]));
  const monthsWithoutPayroll = months.filter((m) => ![...runInfo.values()].some((r) => r.month === m));

  // 2. each run's allocations, summed in the database (exact decimals) by contract and site
  const groups = runs.length
    ? await db.payrollAllocation.groupBy({
        by: ["runId", "contractId", "beatId"],
        where: {
          organizationId: ctx.orgId,
          runId: { in: runs.map((r) => r.id) },
          contractId: opts.contractId ? opts.contractId : { not: null },
          ...(opts.beatId ? { beatId: opts.beatId } : {}),
        },
        _sum: { clientBilling: true, grossAmount: true, employerPension: true, itf: true, nsitf: true, nhfMedical: true, insurance: true, uniformKits: true, recruitmentTraining: true, leaveReliever: true, outsourcingLeaveAllowance: true },
      })
    : [];

  // 3. each contract in each payroll: parts added over sites, then the back office charge worked once, at that line
  const backOfficeByRun = new Map<string, Rate>();
  for (const [runId, info] of runInfo) {
    const rules = await payrollRuleFor(db, ctx.orgId, info.endDate);
    backOfficeByRun.set(runId, pctToRate(rules.backOfficeChargePct));
  }
  const partsOf = (g: (typeof groups)[number]): CostParts => ({
    revenue: koboOrZero(g._sum.clientBilling),
    cost: koboOrZero(g._sum.grossAmount),
    otherCosts: sumKobo(OTHER_COST_FIELDS.map((f) => koboOrZero(g._sum[f]))),
  });
  const addParts = (a: CostParts, b: CostParts): CostParts => ({ revenue: sumKobo([a.revenue, b.revenue]), cost: sumKobo([a.cost, b.cost]), otherCosts: sumKobo([a.otherCosts, b.otherCosts]) });

  const perRunContract = new Map<string, { contractId: string; month: string; runId: string; parts: CostParts }>();
  const siteParts = new Map<string, Map<string | null, CostParts>>(); // contractId -> site -> parts, over all the months shown
  for (const g of groups) {
    if (!g.contractId) continue;
    const info = runInfo.get(g.runId)!;
    const p = partsOf(g);
    const key = `${g.runId}|${g.contractId}`;
    const prev = perRunContract.get(key);
    perRunContract.set(key, { contractId: g.contractId, month: info.month, runId: g.runId, parts: prev ? addParts(prev.parts, p) : p });
    const sites = siteParts.get(g.contractId) ?? new Map<string | null, CostParts>();
    const sp = sites.get(g.beatId);
    sites.set(g.beatId, sp ? addParts(sp, p) : p);
    siteParts.set(g.contractId, sites);
  }

  // 4. names
  const contractIds = [...new Set([...perRunContract.values()].map((v) => v.contractId))];
  const contractRows = contractIds.length
    ? await db.contract.findMany({ where: { organizationId: ctx.orgId, id: { in: contractIds } }, include: { client: { select: { name: true } } } })
    : [];
  const beatIds = [...new Set([...siteParts.values()].flatMap((m) => [...m.keys()].filter((b): b is string => !!b)))];
  const beatRows = beatIds.length ? await db.beat.findMany({ where: { organizationId: ctx.orgId, id: { in: beatIds } }, select: { id: true, name: true } }) : [];
  const beatName = new Map(beatRows.map((b) => [b.id, b.name]));

  // 5. the lines
  const contracts: TrendContract[] = contractRows
    .map((c) => {
      const byMonth: Record<string, ProfitLine> = Object.fromEntries(months.map((m) => [m, zeroLine]));
      for (const v of perRunContract.values()) {
        if (v.contractId !== c.id) continue;
        byMonth[v.month] = addProfitLines([byMonth[v.month], profitLine(v.parts, backOfficeByRun.get(v.runId)!)]);
      }
      const total = addProfitLines(months.map((m) => byMonth[m]));
      const unprofitableMonths = months.filter((m) => !noActivity(byMonth[m]) && isUnprofitable(byMonth[m], threshold.rate));
      const sites: SiteLine[] = [...(siteParts.get(c.id) ?? new Map<string | null, CostParts>()).entries()]
        .map(([beatId, p]) => {
          const l = profitLine(p, pctToRate("0"));
          return {
            beatId,
            beatName: beatId ? (beatName.get(beatId) ?? "Unknown site") : "No site recorded",
            revenue: l.revenue,
            cost: l.cost,
            otherCosts: l.otherCosts,
            grossContribution: l.grossContribution,
            grossMarginHundredths: l.grossMarginHundredths,
          };
        })
        .sort((a, b) => a.beatName.localeCompare(b.beatName));
      return {
        contractId: c.id,
        contractNumber: c.contractNumber,
        contractName: c.name,
        clientName: c.client.name,
        businessLine: c.businessLine,
        byMonth,
        total,
        unprofitableMonths,
        unprofitable: !noActivity(total) && isUnprofitable(total, threshold.rate),
        sites,
      };
    })
    .sort((a, b) => a.clientName.localeCompare(b.clientName) || a.contractName.localeCompare(b.contractName));

  const monthTotals: Record<string, ProfitLine> = Object.fromEntries(months.map((m) => [m, addProfitLines(contracts.map((c) => c.byMonth[m]))]));
  return {
    months,
    contracts,
    monthTotals,
    total: addProfitLines(months.map((m) => monthTotals[m])),
    thresholdPct: threshold.text,
    unprofitableCount: contracts.filter((c) => c.unprofitable).length,
    runsIncluded: runs.length,
    monthsWithoutPayroll,
  };
}
