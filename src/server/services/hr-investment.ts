/**
 * HR analytics, PIECE A6 (the founder's choices of 2026-12-03): workforce cost and HR investment. Benefit cost lines (company-wide: health cover, group life, welfare support, wellness, staff events, other; entered by
 * HR, voided with a reason and never deleted, no person named), HR initiatives (measured by a figure the system already works out, with a baseline frozen when the initiative is created and a target), and the report:
 * workforce cost beside HR investment (benefits + approved training + recruitment), per employee and as a share of workforce cost, a breakdown, and the initiatives side by side with their figures and cost.
 * Recording needs `hr.investment.manage`; the report is read-only and needs `analytics.view`.
 *
 * It invents nothing: a figure built on missing data is returned as null with the reason, never as a zero, and nothing here says that an initiative caused a result. The rules are in `lib/hr-investment.ts`.
 * Money is whole kobo, summed exactly; a per-head figure is rounded half up once. Nothing names a person: costs are company-wide and initiatives carry no personal data.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { addDays, d, iso } from "@/lib/dates";
import {
  BENEFIT_CATEGORIES,
  BENEFIT_CATEGORY_LABELS,
  HR_INVESTMENT_REGISTRY,
  INITIATIVE_METRICS,
  NO_CAUSE_NOTE,
  baselineMonthFor,
  initiativeProgress,
  investmentPerHead,
  investmentShare,
  investmentTotal,
  parseTargetValue,
  startAllowed,
  type HrInvestmentCard,
  type HrInvestmentMetricId,
  type InitiativeMetric,
} from "@/lib/hr-investment";
import { compareValues, defaultMonth, headcountOn, monthBounds, monthsEndingAt, parseMonth, previousMonth, type DataQualityNote, type MetricContract, type MetricEmployee } from "@/lib/hr-metrics";
import { koboToNumber, koboToString, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { executiveDashboard } from "./hr-metrics";
import { todayUtc } from "./hr-policy";
import { productivityReport } from "./productivity";
import { recruitmentReport } from "./recruitment-analytics";

const TREND_MONTHS = 6;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const isRealDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d(s).getTime()) && iso(d(s)) === s;
const monthOf = (date: Date) => iso(date).slice(0, 7);
const optionalText = (max: number, what: string) =>
  z
    .string()
    .trim()
    .max(max, `${what} can be at most ${max} characters.`)
    .optional()
    .transform((v) => (v ? v : undefined));

// ───────────────────────────── Benefit cost lines ─────────────────────────────

const costSchema = z.object({
  category: z.enum(BENEFIT_CATEGORIES, { errorMap: () => ({ message: "Choose a cost category." }) }),
  amount: z.union([z.string(), z.number()]),
  incurredOn: z.string().refine(isRealDay, "Enter the day the cost belongs to as a real date, like 2026-10-08."),
  note: optionalText(200, "The note"),
  initiativeId: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
});

/** Adds one company-wide benefit or welfare cost. No person is named and no health information is kept. Audited with ids, the category, the amount and the day; never the note. */
export async function addBenefitCost(ctx: Ctx, raw: z.input<typeof costSchema>) {
  assertCan(ctx, "hr.investment.manage");
  const v = costSchema.parse(raw);
  const amount: Kobo = toKobo(v.amount);
  if (amount <= 0) throw new BusinessError("The amount must be above zero.");
  if (d(v.incurredOn) > todayUtc()) throw new BusinessError("The day the cost belongs to can't be in the future.");
  let initiativeId: string | null = null;
  if (v.initiativeId) {
    const init = await db.hrInitiative.findFirst({ where: { id: v.initiativeId, organizationId: ctx.orgId }, select: { id: true, status: true } });
    if (!init) throw new BusinessError("Initiative not found.");
    if (init.status === "CANCELLED") throw new BusinessError("That initiative was cancelled, so no cost can be added to it.");
    initiativeId = init.id;
  }
  return db.$transaction(async (tx) => {
    const line = await tx.hrBenefitCostLine.create({
      data: { organizationId: ctx.orgId, category: v.category, amount: koboToString(amount), incurredOn: d(v.incurredOn), note: v.note ?? null, initiativeId, createdBy: ctx.name, createdByUserId: ctx.userId },
    });
    await logAudit(ctx, { action: "HR_BENEFIT_COST_ADD", entity: "HrBenefitCostLine", entityId: line.id, newValue: { category: v.category, amount: koboToString(amount), incurredOn: v.incurredOn, initiativeId } }, tx);
    return line;
  });
}

/** Voids a cost line with a reason. The line stays, marked void, and is no longer counted. The reason is kept on the line, not in the audit log. */
export async function voidBenefitCost(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "hr.investment.manage");
  if (!reason || reason.trim().length < 3) throw new BusinessError("Give a reason for voiding the cost line.");
  const line = await db.hrBenefitCostLine.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!line) throw new BusinessError("Cost line not found.");
  if (line.voidedAt) throw new BusinessError("This cost line is already voided.");
  return db.$transaction(async (tx) => {
    const u = await tx.hrBenefitCostLine.update({ where: { id }, data: { voidedAt: new Date(), voidedBy: ctx.name, voidReason: reason.trim() } });
    await logAudit(ctx, { action: "HR_BENEFIT_COST_VOID", entity: "HrBenefitCostLine", entityId: id, oldValue: { voided: false }, newValue: { voided: true } }, tx);
    return u;
  });
}

/** The cost lines dated in a month, oldest first, voided ones included and marked. For the people who record them: the notes are not in the report. */
export async function listBenefitCosts(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc())) {
  assertCan(ctx, "hr.investment.manage");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(d(today));
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const { from, to } = monthBounds(month);
  const rows = await db.hrBenefitCostLine.findMany({ where: { organizationId: ctx.orgId, incurredOn: { gte: d(from), lte: d(to) } }, orderBy: [{ incurredOn: "asc" }, { createdAt: "asc" }] });
  return rows.map((r) => ({
    id: r.id,
    category: r.category as string,
    amount: koboToNumber(toKobo(r.amount)),
    kobo: toKobo(r.amount) as number,
    incurredOn: iso(r.incurredOn),
    note: r.note,
    initiativeId: r.initiativeId,
    voided: r.voidedAt !== null,
    voidReason: r.voidReason,
  }));
}

// ───────────────────────────── Initiatives ─────────────────────────────

const initiativeSchema = z.object({
  name: z.string().trim().min(3, "Give the initiative a name of at least 3 characters.").max(120, "The name can be at most 120 characters."),
  purpose: optionalText(500, "The purpose"),
  metricId: z.string().min(1, "Choose the figure it is measured by."),
  startDate: z.string().refine(isRealDay, "Enter the start day as a real date, like 2026-10-01."),
  targetValue: z.union([z.string(), z.number()]),
});

/** The month's figure for one of the metrics an initiative can be measured by, read from the report that works it out (so it is exactly what that page shows). Cached for the call. */
async function figureFor(ctx: Ctx, m: InitiativeMetric, month: string, today: string, cache: Map<string, number | null>): Promise<number | null> {
  const key = `${m.source}|${m.id}|${month}`;
  if (cache.has(key)) return cache.get(key)!;
  let value: number | null = null;
  if (m.source === "executive") value = (await executiveDashboard(ctx, month)).cards.find((c) => c.id === m.id)?.value ?? null;
  else if (m.source === "recruitment") value = (await recruitmentReport(ctx, month, today)).cards.find((c) => c.id === m.id)?.value ?? null;
  else value = (await productivityReport(ctx, month, today, { sickness: false, trendMonths: 2 })).cards.find((c) => c.id === m.id)?.value ?? null;
  cache.set(key, value);
  return value;
}

/**
 * Starts an initiative: what it is for, the figure that measures it, the day it starts and a target. The baseline is the system's figure for the month before the start month, FROZEN here and never edited; when the system
 * has no figure for that month the baseline is empty and the page says so. Audited with ids, the figure, the dates and the target; never the name or the purpose.
 */
export async function createInitiative(ctx: Ctx, raw: z.input<typeof initiativeSchema>, today: string = iso(todayUtc())) {
  assertCan(ctx, "hr.investment.manage");
  assertCan(ctx, "analytics.view");
  const v = initiativeSchema.parse(raw);
  const metric = INITIATIVE_METRICS.find((m) => m.id === v.metricId);
  if (!metric) throw new BusinessError("That figure can't measure an initiative. Choose one from the list.");
  if (!startAllowed(v.startDate, today)) throw new BusinessError("An initiative can start any day up to the end of the current month. Choose a day in or before this month.");
  const target = parseTargetValue(v.targetValue, metric.unit);
  if ("error" in target) throw new BusinessError(target.error);
  const baselineMonth = baselineMonthFor(v.startDate);
  const baseline = await figureFor(ctx, metric, baselineMonth, today, new Map());
  return db.$transaction(async (tx) => {
    const row = await tx.hrInitiative.create({
      data: {
        organizationId: ctx.orgId,
        name: v.name,
        purpose: v.purpose ?? null,
        metricId: metric.id,
        startDate: d(v.startDate),
        baselineMonth,
        baselineValue: baseline === null ? null : baseline.toFixed(2),
        targetValue: target.text,
        createdBy: ctx.name,
        createdByUserId: ctx.userId,
      },
    });
    await logAudit(ctx, { action: "HR_INITIATIVE_CREATE", entity: "HrInitiative", entityId: row.id, newValue: { metricId: metric.id, startDate: v.startDate, baselineMonth, baselineValue: baseline, targetValue: target.text } }, tx);
    return row;
  });
}

const closeSchema = z.object({
  status: z.enum(["COMPLETED", "CANCELLED"], { errorMap: () => ({ message: "Choose completed or cancelled." }) }),
  closedOn: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  note: optionalText(500, "The note"),
});

/** Closes an active initiative as completed or cancelled. A cancellation needs a reason. The baseline and the target are never changed. */
export async function closeInitiative(ctx: Ctx, id: string, raw: z.input<typeof closeSchema>, today: string = iso(todayUtc())) {
  assertCan(ctx, "hr.investment.manage");
  const v = closeSchema.parse(raw);
  const init = await db.hrInitiative.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!init) throw new BusinessError("Initiative not found.");
  if (init.status !== "ACTIVE") throw new BusinessError("This initiative is already closed.");
  if (v.status === "CANCELLED" && !v.note) throw new BusinessError("Give a reason for cancelling the initiative.");
  const closedOn = v.closedOn ?? today;
  if (!isRealDay(closedOn)) throw new BusinessError("Enter the closing day as a real date, like 2026-10-31.");
  if (closedOn > today) throw new BusinessError("The closing day can't be in the future.");
  if (closedOn < iso(init.startDate)) throw new BusinessError("The closing day can't be before the initiative started.");
  return db.$transaction(async (tx) => {
    const u = await tx.hrInitiative.update({ where: { id }, data: { status: v.status, closedOn: d(closedOn), closedBy: ctx.name, closeNote: v.note ?? null } });
    await logAudit(ctx, { action: "HR_INITIATIVE_CLOSE", entity: "HrInitiative", entityId: id, oldValue: { status: "ACTIVE" }, newValue: { status: v.status, closedOn } }, tx);
    return u;
  });
}

// ───────────────────────────── The report ─────────────────────────────

/** Workforce cost and HR investment for a month (opening on the last complete month): the figures with their definitions, the previous month and six months of trend; the breakdown; and the initiatives. */
export async function hrInvestmentReport(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc())) {
  assertCan(ctx, "analytics.view");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(d(today));
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const months = monthsEndingAt(month, TREND_MONTHS);
  const prev = previousMonth(month);
  const windowFrom = d(monthBounds(months[0]).from);
  const windowTo = d(monthBounds(month).to);

  const [benefitRows, trainingRows, recruitmentRows, employeeRows, contractRows, initiativeRows, initiativeCosts, executive] = await Promise.all([
    db.hrBenefitCostLine.findMany({ where: { organizationId: ctx.orgId, voidedAt: null, incurredOn: { gte: windowFrom, lte: windowTo } }, select: { category: true, amount: true, incurredOn: true } }),
    db.trainingCostLine.findMany({
      where: { organizationId: ctx.orgId, status: { in: ["APPROVED", "PENDING"] }, session: { sessionDate: { gte: windowFrom, lte: windowTo } } },
      select: { amount: true, status: true, session: { select: { sessionDate: true } } },
    }),
    db.recruitmentCostLine.findMany({ where: { organizationId: ctx.orgId, voidedAt: null, incurredOn: { gte: windowFrom, lte: windowTo } }, select: { amount: true, incurredOn: true } }),
    db.employee.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, employmentDate: true, exitDate: true, status: true } }),
    db.employmentContract.findMany({ where: { organizationId: ctx.orgId }, select: { employeeId: true, type: true, startDate: true, endDate: true } }),
    db.hrInitiative.findMany({ where: { organizationId: ctx.orgId }, orderBy: [{ startDate: "desc" }, { createdAt: "desc" }] }),
    db.hrBenefitCostLine.findMany({ where: { organizationId: ctx.orgId, voidedAt: null, initiativeId: { not: null } }, select: { initiativeId: true, amount: true } }),
    executiveDashboard(ctx, month),
  ]);

  const employees: MetricEmployee[] = employeeRows.map((e) => ({ id: e.id, employmentDate: iso(e.employmentDate), exitDate: e.exitDate ? iso(e.exitDate) : null, status: String(e.status) }));
  const contracts: MetricContract[] = contractRows.map((c) => ({ employeeId: c.employeeId, type: String(c.type), startDate: iso(c.startDate), endDate: c.endDate ? iso(c.endDate) : null }));
  const costCard = executive.cards.find((c) => c.id === "workforce-cost")!;
  const costByMonth = new Map(costCard.trend.map((t) => [t.month, t.value]));

  const sumOf = (rows: Array<{ amount: unknown }>): Kobo | null => (rows.length ? sumKobo(rows.map((r) => toKobo(r.amount))) : null);

  const figuresFor = (m: string) => {
    const { from, to } = monthBounds(m);
    const benefitsIn = benefitRows.filter((r) => monthOf(r.incurredOn) === m);
    const trainingIn = trainingRows.filter((r) => r.status === "APPROVED" && monthOf(r.session.sessionDate) === m);
    const pendingTraining = trainingRows.filter((r) => r.status === "PENDING" && monthOf(r.session.sessionDate) === m);
    const recruitmentIn = recruitmentRows.filter((r) => monthOf(r.incurredOn) === m);
    const benefits = sumOf(benefitsIn);
    const training = sumOf(trainingIn);
    const recruitment = sumOf(recruitmentIn);
    const total = investmentTotal({ benefits, training, recruitment });
    const opening = headcountOn(employees, contracts, iso(addDays(d(from), -1))).direct;
    const closing = headcountOn(employees, contracts, to).direct;
    const workforceCostValue = costByMonth.get(m) ?? null;
    // the workforce cost is the Executive dashboard's own figure, a plain amount in naira with at most two decimals, read back into whole kobo exactly
    const workforceCost: Kobo | null = workforceCostValue === null ? null : toKobo(workforceCostValue);
    return {
      m,
      benefitsIn,
      benefits,
      training,
      recruitment,
      pendingTraining: pendingTraining.length ? sumKobo(pendingTraining.map((r) => toKobo(r.amount))) : null,
      total,
      opening,
      closing,
      perEmployee: total === null ? null : investmentPerHead(total, opening, closing),
      share: total === null || workforceCost === null ? null : investmentShare(total, workforceCost),
    };
  };
  const by = new Map(months.map((m) => [m, figuresFor(m)]));
  const cur = by.get(month)!;
  const before = by.get(prev)!;

  const warn = (code: string, message: string): DataQualityNote => ({ level: "WARNING", code, message });
  const info = (code: string, message: string): DataQualityNote => ({ level: "INFO", code, message });
  const build = (
    id: HrInvestmentMetricId,
    pick: (f: ReturnType<typeof figuresFor>) => number | null,
    notAvailable: (f: ReturnType<typeof figuresFor>) => string,
    details: HrInvestmentCard["details"],
    quality: DataQualityNote[],
  ): HrInvestmentCard => {
    const def = HR_INVESTMENT_REGISTRY[id];
    const value = pick(cur);
    const previous = pick(before);
    return {
      id,
      name: def.name,
      unit: def.unit,
      value,
      previous,
      ...compareValues(value, previous, def.betterWhen),
      trend: months.map((m) => ({ month: m, value: pick(by.get(m)!) })),
      notAvailable: value === null ? notAvailable(cur) : null,
      details: value === null ? [] : details,
      quality,
    };
  };
  const kobo = (k: Kobo | null) => (k === null ? null : koboToNumber(k));

  const investmentQuality: DataQualityNote[] = [];
  if (cur.pendingTraining !== null) investmentQuality.push(warn("TRAINING_PENDING", `Training cost of ${koboToString(cur.pendingTraining)} naira for sessions in this month is still waiting for approval and is not counted.`));
  if (cur.total !== null && cur.benefits === null) investmentQuality.push(info("NO_BENEFIT_COST", "No benefit or welfare cost is recorded with a date in this month: it may simply not have been entered."));
  const investmentCard = build(
    "hr-investment",
    (f) => kobo(f.total),
    () => "Not available: no benefit, training or recruitment cost is recorded for this month.",
    [
      { label: "Benefit and welfare costs", value: cur.benefits === null ? "None recorded" : `₦${koboToString(cur.benefits)}` },
      { label: "Approved training costs", value: cur.training === null ? "None recorded" : `₦${koboToString(cur.training)}` },
      { label: "Recruitment costs", value: cur.recruitment === null ? "None recorded" : `₦${koboToString(cur.recruitment)}` },
    ],
    investmentQuality,
  );
  const perEmployeeCard = build(
    "hr-investment-per-employee",
    (f) => kobo(f.perEmployee),
    (f) => (f.total === null ? "Not available: no HR investment is recorded for this month." : "Not available: nobody was on the register at the start or end of this month."),
    [{ label: "Average direct headcount", value: (cur.opening + cur.closing) % 2 === 0 ? String((cur.opening + cur.closing) / 2) : `${(cur.opening + cur.closing - 1) / 2}.5` }],
    [],
  );
  const shareCard = build(
    "hr-investment-share",
    (f) => f.share,
    (f) => (f.total === null ? "Not available: no HR investment is recorded for this month." : "Not available: there is no workforce cost for this month (no approved, locked or paid payroll run)."),
    [{ label: "Workforce cost of the month", value: costCard.value === null ? "None" : `₦${koboToString(toKobo(costCard.value))}` }],
    [],
  );
  const cards = [investmentCard, perEmployeeCard, shareCard];

  // the breakdown: each benefit category, then training and recruitment, for the month and the one before
  const categoryKobo = (f: ReturnType<typeof figuresFor>, c: string) => sumOf(f.benefitsIn.filter((r) => String(r.category) === c));
  const breakdown = [
    ...BENEFIT_CATEGORIES.map((c) => ({ key: c as string, group: "Benefits", label: BENEFIT_CATEGORY_LABELS[c], current: kobo(categoryKobo(cur, c)), previous: kobo(categoryKobo(before, c)) })),
    { key: "TRAINING", group: "Training", label: "Training (approved costs)", current: kobo(cur.training), previous: kobo(before.training) },
    { key: "RECRUITMENT", group: "Recruitment", label: "Recruitment", current: kobo(cur.recruitment), previous: kobo(before.recruitment) },
  ];

  // initiatives: the baseline is the one frozen when each was created; the figure now is read from the system for the month chosen
  const cache = new Map<string, number | null>();
  const costOf = new Map<string, Kobo[]>();
  for (const c of initiativeCosts) if (c.initiativeId) costOf.set(c.initiativeId, [...(costOf.get(c.initiativeId) ?? []), toKobo(c.amount)]);
  const initiatives = [];
  for (const i of initiativeRows) {
    const metric = INITIATIVE_METRICS.find((m) => m.id === i.metricId);
    if (!metric) continue;
    const started = iso(i.startDate).slice(0, 7) <= month;
    const actual = started ? await figureFor(ctx, metric, month, today, cache) : null;
    const baseline = i.baselineValue === null ? null : Number(i.baselineValue.toString());
    const target = Number(i.targetValue.toString());
    const progress = initiativeProgress({ baseline, actual, target, betterWhen: metric.betterWhen });
    const cost = sumKobo(costOf.get(i.id) ?? []);
    initiatives.push({
      id: i.id,
      name: i.name,
      purpose: i.purpose,
      status: i.status as string,
      metricId: metric.id,
      metricName: metric.name,
      unit: metric.unit,
      betterWhen: metric.betterWhen,
      startDate: iso(i.startDate),
      closedOn: i.closedOn ? iso(i.closedOn) : null,
      closeNote: i.closeNote,
      baselineMonth: i.baselineMonth,
      baseline,
      target,
      started,
      actual,
      ...progress,
      cost: koboToNumber(cost),
      costKobo: cost as number,
    });
  }
  initiatives.sort((a, b) => (a.status === "ACTIVE" ? 0 : 1) - (b.status === "ACTIVE" ? 0 : 1) || (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));

  const quality: DataQualityNote[] = [...cards.flatMap((c) => c.quality)];
  const noBaseline = initiatives.filter((i) => i.status === "ACTIVE" && i.baseline === null).length;
  if (noBaseline > 0) quality.push(warn("INITIATIVE_NO_BASELINE", `${plural(noBaseline, "active initiative has", "active initiatives have")} no baseline, because the system had no figure for the month before ${noBaseline === 1 ? "it" : "they"} started.`));

  return { month, previousMonth: prev, today, workforceCost: costCard, cards, breakdown, initiatives, quality, noCauseNote: NO_CAUSE_NOTE };
}
