/**
 * HR analytics, PIECE A1: the executive dashboard's four cards (headcount, turnover, workforce cost, invoiced revenue) for a month. Read-only; needs `analytics.view`.
 *
 * It reads only what the system already records (the employee register, contracts, approved exits, payroll run totals, client invoices) and invents nothing: a figure built on
 * missing data is returned as null with the reason, never as a zero. The rules (definitions, headcount, comparison) are in `lib/hr-metrics.ts`; the exit nature rule and the turnover
 * rate are the Attrition report's own (`lib/attrition.ts`), so the two always agree. Money is whole kobo, summed exactly, and a cost per head is rounded half up once. Nothing here
 * names or identifies a person: everything is a count or a total.
 */
import type { Ctx } from "@/lib/auth/context";
import { exitNature, turnoverRates } from "@/lib/attrition";
import { addDays, d, iso } from "@/lib/dates";
import {
  compareValues,
  defaultMonth,
  headcountOn,
  METRIC_REGISTRY,
  monthBounds,
  monthsEndingAt,
  parseMonth,
  previousMonth,
  statusWithoutExitDate,
  typeOn,
  type DataQualityNote,
  type MetricCard,
  type MetricContract,
  type MetricEmployee,
  type MetricId,
} from "@/lib/hr-metrics";
import { koboOrZero, koboToNumber, mulDiv, sumKobo, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { assertCan, BusinessError, db } from "./_base";
import { todayUtc } from "./hr-policy";

const TREND_MONTHS = 6;
/** Payroll runs whose employer cost counts: approved, locked or paid (never a draft, one awaiting approval, or a superseded one). */
const COST_STATUSES = ["APPROVED", "LOCKED", "PAID"] as const;
/** Invoices that count as revenue: issued (the invoice proper), partly paid or paid. */
const REVENUE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "PAID"] as const;
const SEPARATE = ["CONSULTANT", "INTERNSHIP"];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const monthOf = (date: Date) => iso(date).slice(0, 7);

export async function executiveDashboard(ctx: Ctx, monthInput?: string | null) {
  assertCan(ctx, "analytics.view");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(todayUtc());
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const months = monthsEndingAt(month, TREND_MONTHS);
  const prev = previousMonth(month);
  const windowFrom = d(monthBounds(months[0]).from);
  const windowTo = d(monthBounds(month).to);

  const [employeeRows, contractRows, exitRows, runs, invoices, everIssued] = await Promise.all([
    db.employee.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, employmentDate: true, exitDate: true, status: true } }),
    db.employmentContract.findMany({ where: { organizationId: ctx.orgId }, select: { employeeId: true, type: true, startDate: true, endDate: true } }),
    db.exitRecord.findMany({
      where: { organizationId: ctx.orgId, status: { in: ["APPROVED", "PENDING"] }, lastWorkingDate: { gte: windowFrom, lte: windowTo } },
      select: { employeeId: true, exitType: true, status: true, reasonCategory: true, lastWorkingDate: true },
    }),
    db.payrollRun.findMany({
      where: { organizationId: ctx.orgId, status: { in: [...COST_STATUSES] as never }, period: { OR: months.map((m) => ({ year: Number(m.slice(0, 4)), month: Number(m.slice(5)) })) } },
      select: { status: true, totalEmployerCost: true, period: { select: { year: true, month: true } } },
    }),
    db.clientInvoice.findMany({
      where: { organizationId: ctx.orgId, invoiceDate: { gte: windowFrom, lte: windowTo } },
      select: { status: true, subtotal: true, invoiceDate: true },
    }),
    db.clientInvoice.count({ where: { organizationId: ctx.orgId, status: { in: [...REVENUE_STATUSES] as never } } }),
  ]);

  const employees: MetricEmployee[] = employeeRows.map((e) => ({ id: e.id, employmentDate: iso(e.employmentDate), exitDate: e.exitDate ? iso(e.exitDate) : null, status: String(e.status) }));
  const contracts: MetricContract[] = contractRows.map((c) => ({ employeeId: c.employeeId, type: String(c.type), startDate: iso(c.startDate), endDate: c.endDate ? iso(c.endDate) : null }));
  const contractsOf = new Map<string, MetricContract[]>();
  for (const c of contracts) contractsOf.set(c.employeeId, [...(contractsOf.get(c.employeeId) ?? []), c]);

  /** A leaver's type: the contract in force on the last working day, or the day before (the contract can end with the job). Unknown when there was none. */
  const leaverType = (employeeId: string, lastWorkingDay: string) => {
    const cs = contractsOf.get(employeeId) ?? [];
    const onTheDay = typeOn(cs, lastWorkingDay);
    return onTheDay !== "UNKNOWN" ? onTheDay : typeOn(cs, iso(addDays(d(lastWorkingDay), -1)));
  };

  const figures = (m: string) => {
    const { from, to } = monthBounds(m);
    const opening = headcountOn(employees, contracts, iso(addDays(d(from), -1)));
    const closing = headcountOn(employees, contracts, to);
    const exits = exitRows.filter((x) => x.status === "APPROVED" && monthOf(x.lastWorkingDate) === m);
    const direct = exits.filter((x) => !SEPARATE.includes(leaverType(x.employeeId, iso(x.lastWorkingDate))));
    const days = Number(to.slice(8));
    const rates = opening.direct + closing.direct > 0 ? turnoverRates(direct.length, opening.direct, closing.direct, days) : null;
    const runsIn = runs.filter((r) => r.period.year === Number(m.slice(0, 4)) && r.period.month === Number(m.slice(5)));
    const cost: Kobo | null = runsIn.length ? sumKobo(runsIn.map((r) => koboOrZero(r.totalEmployerCost))) : null;
    const invoicesIn = invoices.filter((i) => monthOf(i.invoiceDate) === m);
    const counted = invoicesIn.filter((i) => (REVENUE_STATUSES as readonly string[]).includes(String(i.status)));
    const revenue: Kobo | null = counted.length ? sumKobo(counted.map((i) => koboOrZero(i.subtotal))) : null;
    return { m, opening, closing, exits, direct, days, rates, runsIn, cost, invoicesIn, revenue };
  };
  const byMonth = new Map(months.map((m) => [m, figures(m)]));
  const cur = byMonth.get(month)!;
  const before = byMonth.get(prev)!;

  const build = (id: MetricId, pick: (f: ReturnType<typeof figures>) => number | null, notAvailable: string | null, details: MetricCard["details"], quality: DataQualityNote[]): MetricCard => {
    const def = METRIC_REGISTRY[id];
    const value = pick(cur);
    const previous = pick(before);
    return {
      id,
      name: def.name,
      unit: def.unit,
      value,
      previous,
      ...compareValues(value, previous, def.betterWhen),
      trend: months.map((m) => ({ month: m, value: pick(byMonth.get(m)!) })),
      notAvailable: value === null ? notAvailable : null,
      details: value === null ? [] : details,
      quality,
    };
  };
  const warn = (code: string, message: string): DataQualityNote => ({ level: "WARNING", code, message });

  // headcount
  const odd = statusWithoutExitDate(employees);
  const headcountQuality: DataQualityNote[] = [];
  if (cur.closing.unknownType > 0)
    headcountQuality.push(warn("UNKNOWN_TYPE", `${plural(cur.closing.unknownType, "employee has", "employees have")} no contract on file at the month end, so their type is unknown. They are counted as direct employees.`));
  if (odd > 0) headcountQuality.push(warn("STATUS_WITHOUT_EXIT_DATE", `${plural(odd, "employee is", "employees are")} marked as having left but ${odd === 1 ? "has" : "have"} no exit date, so ${odd === 1 ? "they are" : "they are"} not counted in any month.`));
  headcountQuality.push({ level: "INFO", code: "OUTSOURCED_NOT_SEPARABLE", message: "Outsourced staff cannot be separated from direct employees: the system has no flag for them yet." });
  const headcount = build(
    "headcount",
    (f) => f.closing.direct,
    null,
    [
      { label: "Consultants and interns", value: String(cur.closing.separate) },
      { label: "All employees (the Attrition report's figure)", value: String(cur.closing.all) },
    ],
    headcountQuality,
  );

  // turnover
  const missingReason = cur.direct.filter((x) => !x.reasonCategory).length;
  const pending = exitRows.filter((x) => x.status === "PENDING" && monthOf(x.lastWorkingDate) === month).length;
  const turnoverQuality: DataQualityNote[] = [];
  if (missingReason > 0) turnoverQuality.push(warn("EXIT_REASON_MISSING", `${plural(missingReason, "leaver has", "leavers have")} no exit reason recorded. ${missingReason === 1 ? "They are" : "They are"} counted.`));
  if (pending > 0) turnoverQuality.push(warn("EXITS_PENDING", `${plural(pending, "exit is", "exits are")} still waiting for approval with a last working day in this month and ${pending === 1 ? "is" : "are"} not counted.`));
  const nature = { VOLUNTARY: 0, INVOLUNTARY: 0, OTHER: 0 };
  for (const x of cur.direct) nature[exitNature(String(x.exitType))]++;
  const turnover = build(
    "turnover",
    (f) => (f.rates ? f.rates.rate : null),
    "There is nobody on the register in this month, so there is no rate.",
    [
      { label: "Leavers", value: String(cur.direct.length) },
      { label: "Voluntary", value: String(nature.VOLUNTARY) },
      { label: "Involuntary", value: String(nature.INVOLUNTARY) },
      { label: "End of contract or death", value: String(nature.OTHER) },
      { label: "Average headcount", value: String(cur.rates?.average ?? 0) },
      { label: "Annualised rate", value: `${cur.rates?.annualised ?? 0}%` },
    ],
    turnoverQuality,
  );

  // workforce cost
  const costQuality: DataQualityNote[] = [];
  if (cur.runsIn.some((r) => String(r.status) === "APPROVED")) costQuality.push(warn("COST_NOT_FINAL", "A payroll for this month is approved but not yet locked, so the figure can still change."));
  const costDetails: MetricCard["details"] = [];
  if (cur.cost !== null && cur.opening.direct + cur.closing.direct > 0) costDetails.push({ label: "Cost per head (average headcount)", value: naira(koboToNumber(mulDiv(cur.cost, 2, cur.opening.direct + cur.closing.direct))) });
  const workforceCost = build("workforce-cost", (f) => (f.cost === null ? null : koboToNumber(f.cost)), "Not available: no approved payroll for this month.", costDetails, costQuality);

  // revenue
  const draftsInvoices = cur.invoicesIn.filter((i) => ["DRAFT", "SUBMITTED"].includes(String(i.status))).length;
  const revenueQuality: DataQualityNote[] = [];
  if (draftsInvoices > 0) revenueQuality.push(warn("REVENUE_DRAFTS", `${plural(draftsInvoices, "invoice dated", "invoices dated")} in this month ${draftsInvoices === 1 ? "is" : "are"} still a draft or waiting for approval and ${draftsInvoices === 1 ? "is" : "are"} not counted.`));
  const revenue = build(
    "revenue",
    (f) => (f.revenue === null ? null : koboToNumber(f.revenue)),
    everIssued === 0 ? "Not available: this company has not issued an invoice in the system, so invoicing is not tracked." : "Not available: no invoice was issued with a date in this month.",
    [],
    revenueQuality,
  );

  const cards = [headcount, turnover, workforceCost, revenue];
  return {
    month,
    previousMonth: prev,
    cards,
    quality: cards.flatMap((c) => c.quality),
    reconciliation: {
      allEmployeesOpening: cur.opening.all,
      allEmployeesClosing: cur.closing.all,
      allEmployeesLeavers: cur.exits.length,
      directClosing: cur.closing.direct,
      separateClosing: cur.closing.separate,
      directLeavers: cur.direct.length,
    },
  };
}
