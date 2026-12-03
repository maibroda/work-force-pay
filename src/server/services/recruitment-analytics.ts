/**
 * HR analytics, PIECE A4 (the founder's choices of 2026-12-03): recruitment. Recruitment cost lines (entered by HR against a requisition, voided and never deleted) and the recruitment report: time to
 * fill, time to hire, cost per hire, offer acceptance rate, the funnel, applicants and hires by source, ageing and targets. The report is read-only and needs `analytics.view`.
 *
 * It reads only what the system already records and invents nothing: a figure built on missing data is returned as null with the reason, never as a zero. The rules are in `lib/recruitment-metrics.ts`.
 * Money is whole kobo, summed exactly, and a cost per hire is rounded half up once. Everything in the report is a count, a duration or a total: no candidate, requisition number or cost note appears.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { compareValues, defaultMonth, monthBounds, monthsEndingAt, parseMonth, previousMonth, type DataQualityNote } from "@/lib/hr-metrics";
import { koboToNumber, koboToString, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import {
  AGE_BANDS,
  COST_CATEGORIES,
  RECRUITMENT_REGISTRY,
  acceptanceRate,
  ageBand,
  costPerHire,
  currentTarget,
  daysBetween,
  funnelStages,
  summariseDays,
  targetStatus,
  type RecruitmentCard,
  type RecruitmentMetricId,
} from "@/lib/recruitment-metrics";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { todayUtc } from "./hr-policy";

const TREND_MONTHS = 6;
const OPEN_STAGES = ["APPLIED", "SCREENING", "INTERVIEW", "ASSESSMENT", "OFFER"];
const DAY = 86_400_000;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const isRealDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d(s).getTime()) && iso(d(s)) === s;

// ───────────────────────────── Cost lines ─────────────────────────────

const costSchema = z.object({
  requisitionId: z.string().min(1, "Choose a requisition"),
  category: z.enum(COST_CATEGORIES, { errorMap: () => ({ message: "Choose a cost category." }) }),
  amount: z.union([z.string(), z.number()]),
  incurredOn: z.string().refine(isRealDay, "Enter the day the cost was incurred as a real date, like 2026-10-08."),
  note: z
    .string()
    .trim()
    .max(200, "The note can be at most 200 characters.")
    .optional()
    .transform((v) => (v ? v : undefined)),
});

/** Adds one cash cost to a requisition. Staff time and salaries are not recorded here. Audited with ids, the category, the amount and the day; never the note. */
export async function addRecruitmentCost(ctx: Ctx, raw: z.input<typeof costSchema>) {
  assertCan(ctx, "hr.manage");
  const v = costSchema.parse(raw);
  const amount: Kobo = toKobo(v.amount);
  if (amount <= 0) throw new BusinessError("The amount must be above zero.");
  if (d(v.incurredOn) > todayUtc()) throw new BusinessError("The day the cost was incurred can't be in the future.");
  const req = await db.jobRequisition.findFirst({ where: { id: v.requisitionId, organizationId: ctx.orgId }, select: { id: true } });
  if (!req) throw new BusinessError("Requisition not found.");
  return db.$transaction(async (tx) => {
    const line = await tx.recruitmentCostLine.create({
      data: { organizationId: ctx.orgId, requisitionId: req.id, category: v.category, amount: koboToString(amount), incurredOn: d(v.incurredOn), note: v.note ?? null, createdBy: ctx.name, createdByUserId: ctx.userId },
    });
    await logAudit(ctx, { action: "RECRUITMENT_COST_ADD", entity: "RecruitmentCostLine", entityId: line.id, newValue: { requisitionId: req.id, category: v.category, amount: koboToString(amount), incurredOn: v.incurredOn } }, tx);
    return line;
  });
}

/** Voids a cost line with a reason. The line stays, marked void, and is no longer counted. The reason is kept on the line, not in the audit log. */
export async function voidRecruitmentCost(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "hr.manage");
  if (!reason || reason.trim().length < 3) throw new BusinessError("Give a reason for voiding the cost line.");
  const line = await db.recruitmentCostLine.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!line) throw new BusinessError("Cost line not found.");
  if (line.voidedAt) throw new BusinessError("This cost line is already voided.");
  return db.$transaction(async (tx) => {
    const u = await tx.recruitmentCostLine.update({ where: { id }, data: { voidedAt: new Date(), voidedBy: ctx.name, voidReason: reason.trim() } });
    await logAudit(ctx, { action: "RECRUITMENT_COST_VOID", entity: "RecruitmentCostLine", entityId: id, oldValue: { voided: false }, newValue: { voided: true } }, tx);
    return u;
  });
}

/** The cost lines of one requisition, oldest first, voided ones included and marked. */
export async function listRecruitmentCosts(ctx: Ctx, requisitionId: string) {
  assertCan(ctx, "hr.view");
  const rows = await db.recruitmentCostLine.findMany({ where: { organizationId: ctx.orgId, requisitionId }, orderBy: [{ incurredOn: "asc" }, { createdAt: "asc" }] });
  return rows.map((r) => ({
    id: r.id,
    category: r.category as string,
    amount: koboToNumber(toKobo(r.amount)),
    /** The exact amount in whole kobo, for adding up. */
    kobo: toKobo(r.amount) as number,
    incurredOn: iso(r.incurredOn),
    note: r.note,
    voided: r.voidedAt !== null,
    voidReason: r.voidReason,
    voidedBy: r.voidedBy,
    createdBy: r.createdBy,
  }));
}

// ───────────────────────────── The report ─────────────────────────────

/** Recruitment for a month (opening on the last complete month), each figure with its definition, the previous month, six months of trend and its target; the funnel; sources; ageing. */
export async function recruitmentReport(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc())) {
  assertCan(ctx, "analytics.view");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(d(today));
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const months = monthsEndingAt(month, TREND_MONTHS);
  const prev = previousMonth(month);
  const from = d(monthBounds(months[0]).from);
  const to = d(monthBounds(month).to);
  const toNext = new Date(to.getTime() + DAY);

  const [offerRows, costRows, hireRows, appliedRows, openRequisitions, openCandidates, targetRows] = await Promise.all([
    db.jobOffer.findMany({
      where: { organizationId: ctx.orgId, status: { in: ["ACCEPTED", "DECLINED"] }, OR: [{ acceptedOn: { gte: from, lte: to } }, { respondedAt: { gte: from, lt: toNext } }] },
      select: { status: true, acceptedOn: true, respondedAt: true, candidate: { select: { createdAt: true, requisition: { select: { approvedAt: true } } } } },
    }),
    db.recruitmentCostLine.findMany({ where: { organizationId: ctx.orgId, voidedAt: null, incurredOn: { gte: from, lte: to } }, select: { amount: true, incurredOn: true } }),
    db.candidate.findMany({ where: { organizationId: ctx.orgId, stage: "HIRED", employeeId: { not: null }, employee: { employmentDate: { gte: from, lte: to } } }, select: { employee: { select: { employmentDate: true } } } }),
    db.candidate.findMany({
      where: { organizationId: ctx.orgId, createdAt: { gte: from, lt: toNext } },
      select: { stage: true, source: true, interviews: { select: { id: true }, take: 1 }, offers: { select: { status: true, sentAt: true } } },
    }),
    db.jobRequisition.findMany({ where: { organizationId: ctx.orgId, status: "APPROVED" }, select: { approvedAt: true, targetStartDate: true } }),
    db.candidate.findMany({ where: { organizationId: ctx.orgId, stage: { in: OPEN_STAGES as never } }, select: { stageChangedAt: true } }),
    db.metricTarget.findMany({ where: { organizationId: ctx.orgId, metricId: { in: Object.keys(RECRUITMENT_REGISTRY) } }, select: { metricId: true, value: true, effectiveFrom: true } }),
  ]);

  // the day an offer was answered: an acceptance by its accepted-on day (or, for an older record, the day the answer was recorded), a decline by the day it was recorded
  const answered = offerRows.map((o) => {
    const legacy = o.status === "ACCEPTED" && o.acceptedOn === null;
    const day = o.status === "ACCEPTED" ? iso(o.acceptedOn ?? o.respondedAt) : iso(o.respondedAt);
    return {
      accepted: o.status === "ACCEPTED",
      legacy,
      day,
      month: day.slice(0, 7),
      appliedOn: iso(o.candidate.createdAt),
      approvedOn: o.candidate.requisition.approvedAt ? iso(o.candidate.requisition.approvedAt) : null,
    };
  });

  const figuresFor = (m: string) => {
    const mine = answered.filter((a) => a.month === m);
    const acceptedHere = mine.filter((a) => a.accepted);
    const declined = mine.filter((a) => !a.accepted).length;
    const fill = summariseDays(acceptedHere.map((a) => (a.approvedOn ? daysBetween(a.approvedOn, a.day) : -1)));
    const hire = summariseDays(acceptedHere.map((a) => daysBetween(a.appliedOn, a.day)));
    const lines = costRows.filter((c) => iso(c.incurredOn).slice(0, 7) === m);
    const cost: Kobo | null = lines.length ? sumKobo(lines.map((c) => toKobo(c.amount))) : null;
    const hires = hireRows.filter((h) => h.employee && iso(h.employee.employmentDate).slice(0, 7) === m).length;
    const perHire = cost !== null ? costPerHire(cost, hires) : null;
    return { m, acceptedHere, accepted: acceptedHere.length, declined, fill, hire, cost, hires, perHire, rate: acceptanceRate(acceptedHere.length, declined) };
  };
  const by = new Map(months.map((m) => [m, figuresFor(m)]));
  const cur = by.get(month)!;
  const before = by.get(prev)!;

  const history = (id: string) => targetRows.filter((t) => t.metricId === id).map((t) => ({ effectiveFrom: iso(t.effectiveFrom), value: Number(t.value.toString()) }));
  const lastDay = monthBounds(month).to;
  const warn = (code: string, message: string): DataQualityNote => ({ level: "WARNING", code, message });

  const build = (
    id: RecruitmentMetricId,
    pick: (f: ReturnType<typeof figuresFor>) => number | null,
    notAvailable: (f: ReturnType<typeof figuresFor>) => string,
    details: RecruitmentCard["details"],
    quality: DataQualityNote[],
    showDetailsWithoutValue = false,
  ): RecruitmentCard => {
    const def = RECRUITMENT_REGISTRY[id];
    const value = pick(cur);
    const previous = pick(before);
    const target = currentTarget(history(id), lastDay);
    return {
      id,
      name: def.name,
      unit: def.unit,
      value,
      previous,
      ...compareValues(value, previous, def.betterWhen),
      trend: months.map((m) => ({ month: m, value: pick(by.get(m)!) })),
      target,
      targetStatus: targetStatus(value, target, def.betterWhen),
      notAvailable: value === null ? notAvailable(cur) : null,
      details: value === null && !showDetailsWithoutValue ? [] : details,
      quality,
    };
  };

  const legacy = cur.acceptedHere.filter((a) => a.legacy).length;
  const durationQuality = (ignored: number): DataQualityNote[] => [
    ...(legacy > 0 ? [warn("LEGACY_ACCEPTED_DATE", `${plural(legacy, "offer accepted in this month has", "offers accepted in this month have")} no accepted-on day (recorded before it existed), so the day the answer was recorded is used.`)] : []),
    ...(ignored > 0 ? [warn("NEGATIVE_DURATION", `${plural(ignored, "duration was", "durations were")} left out because a date is missing or out of order, so the figure is worked out without ${ignored === 1 ? "it" : "them"}.`)] : []),
  ];
  const noneAccepted = "Not available: no offer was accepted in this month.";
  const allIgnored = (f: ReturnType<typeof figuresFor>) => (f.accepted === 0 ? noneAccepted : "Not available: every offer accepted in this month has a date that is missing or out of order.");
  const dayLabels = (s: { count: number; median: number | null }): RecruitmentCard["details"] => [
    { label: "Offers accepted", value: String(s.count) },
    { label: "Median", value: `${s.median} days` },
  ];

  const timeToFill = build("time-to-fill", (f) => f.fill.average, allIgnored, dayLabels(cur.fill), durationQuality(cur.fill.ignored));
  const timeToHire = build("time-to-hire", (f) => f.hire.average, allIgnored, dayLabels(cur.hire), durationQuality(cur.hire.ignored));
  const costCard = build(
    "cost-per-hire",
    (f) => (f.perHire === null ? null : koboToNumber(f.perHire)),
    (f) => (f.cost === null ? "Not available: no recruitment cost was recorded with a date in this month." : "Not available: no one started in this month, so the cost cannot be divided."),
    [
      { label: "Recruitment cost recorded", value: cur.cost === null ? "None" : naira(koboToNumber(cur.cost)) },
      { label: "Hires starting in the month", value: String(cur.hires) },
    ],
    [],
    true,
  );
  const acceptance = build("offer-acceptance-rate", (f) => f.rate, () => "Not available: no offer was answered in this month.", [
    { label: "Accepted", value: String(cur.accepted) },
    { label: "Declined", value: String(cur.declined) },
  ], []);
  const cards = [timeToFill, timeToHire, costCard, acceptance];

  // the funnel, and applicants and hires by source: the candidates who applied in the six months to the month chosen
  const funnel = funnelStages(
    appliedRows.map((c) => ({ stage: String(c.stage), hasInterview: c.interviews.length > 0, offerSent: c.offers.some((o) => o.sentAt !== null), offerAccepted: c.offers.some((o) => o.status === "ACCEPTED") })),
  );
  const sources = new Map<string, { applied: number; hired: number }>();
  for (const c of appliedRows) {
    const row = sources.get(String(c.source)) ?? { applied: 0, hired: 0 };
    row.applied += 1;
    if (c.stage === "HIRED") row.hired += 1;
    sources.set(String(c.source), row);
  }
  const bySource = [...sources.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.applied - a.applied || a.source.localeCompare(b.source));

  // ageing, as of today
  const bands = (days: number[]) => AGE_BANDS.map((band) => ({ band: band as string, count: days.filter((x) => ageBand(x) === band).length }));
  const reqAges = openRequisitions.filter((r) => r.approvedAt !== null).map((r) => daysBetween(iso(r.approvedAt), today));
  const ageing = {
    requisitions: { open: openRequisitions.length, bands: bands(reqAges), pastTargetStart: openRequisitions.filter((r) => r.targetStartDate !== null && iso(r.targetStartDate) < today).length },
    candidates: { total: openCandidates.length, bands: bands(openCandidates.map((c) => daysBetween(iso(c.stageChangedAt), today))) },
  };

  return {
    month,
    previousMonth: prev,
    today,
    cards,
    funnel: { from: months[0], to: month, stages: funnel, inPipeline: openCandidates.length },
    bySource,
    ageing,
    quality: cards.flatMap((c) => c.quality),
  };
}
