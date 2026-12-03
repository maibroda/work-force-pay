/**
 * HR analytics, PIECE A7: the one-page scorecard. Ten headline figures, one or two from each area, each with the previous month, the target and whether it meets it.
 *
 * Nothing is worked out again here. Every figure is read from the report that owns it (the Executive dashboard, Recruitment, Productivity, Workforce cost and HR investment, and the closed
 * employee survey), so the scorecard can never disagree with the page behind it. A month is LIVE until someone with the HR investment right freezes it: the rows are then stored exactly as
 * they were and always shown and exported from the store, marked frozen. There is no automatic freezing, no edit and no unfreeze.
 *
 * Opening it needs `analytics.view`. Absenteeism is read WITHOUT the sickness detail, so nothing here reads a sickness record. Engagement is shown only to people who may read survey results.
 * Nothing names a person.
 */
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { defaultMonth, monthBounds, parseMonth, previousMonth } from "@/lib/hr-metrics";
import { SCORECARD_DEFINITIONS, parseSnapshot, scorecardRow, serialiseSnapshot, type ScorecardDefinition, type ScorecardId, type ScorecardRow } from "@/lib/scorecard";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { todayUtc } from "./hr-policy";
import { executiveDashboard } from "./hr-metrics";
import { recruitmentReport } from "./recruitment-analytics";
import { productivityReport } from "./productivity";
import { hrInvestmentReport } from "./hr-investment";
import { canReadSurveyResults, enpsForMonth } from "./survey";

const BAD_MONTH = "That month isn't valid. Use the form 2026-10.";

type AnyCard = { id: string; value: number | null; previous: number | null; notAvailable: string | null; target?: number | null };

const def = (id: ScorecardId): ScorecardDefinition => SCORECARD_DEFINITIONS.find((x) => x.id === id)!;

/** The ten rows for a month, read live from the reports that own the figures. */
export async function liveRows(ctx: Ctx, month: string, today: string): Promise<ScorecardRow[]> {
  const prev = previousMonth(month);
  const readsSurveys = canReadSurveyResults(ctx);
  const [exec, rec, prod, inv, enps, enpsPrev] = await Promise.all([
    executiveDashboard(ctx, month),
    recruitmentReport(ctx, month, today),
    productivityReport(ctx, month, today, { sickness: false, trendMonths: 2 }),
    hrInvestmentReport(ctx, month, today),
    readsSurveys ? enpsForMonth(ctx, monthBounds(month).from, monthBounds(month).to) : Promise.resolve(null),
    readsSurveys ? enpsForMonth(ctx, monthBounds(prev).from, monthBounds(prev).to) : Promise.resolve(null),
  ]);
  const cards = new Map<string, AnyCard>();
  for (const c of [...(exec.cards as AnyCard[]), ...(rec.cards as AnyCard[]), ...(prod.cards as AnyCard[]), ...(inv.cards as AnyCard[])]) cards.set(c.id, c);

  return SCORECARD_DEFINITIONS.map((d) => {
    if (d.id === "engagement") {
      return scorecardRow(d, { value: enps, previous: enpsPrev, restricted: !readsSurveys, notAvailable: "No survey closed in this month, or too few people answered it." });
    }
    const c = cards.get(d.id);
    if (!c) return scorecardRow(d, { value: null, previous: null, notAvailable: "This figure could not be read." });
    return scorecardRow(d, { value: c.value, previous: c.previous, target: c.target ?? null, notAvailable: c.notAvailable });
  });
}

export interface ScorecardView {
  organization: string;
  month: string;
  previousMonth: string;
  frozen: { at: string; by: string } | null;
  rows: ScorecardRow[];
}

/** A frozen month still holds the engagement figure as it was; a viewer who may not read survey results does not get that number. */
function restrictFor(ctx: Ctx, rows: ScorecardRow[]): ScorecardRow[] {
  if (canReadSurveyResults(ctx)) return rows;
  return rows.map((r) => (r.id === "engagement" ? scorecardRow(def("engagement"), { value: null, previous: null, restricted: true }) : r));
}

export async function scorecard(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc())): Promise<ScorecardView> {
  assertCan(ctx, "analytics.view");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(todayUtc());
  if (!month) throw new BusinessError(BAD_MONTH);
  const [org, snap] = await Promise.all([db.organization.findUnique({ where: { id: ctx.orgId }, select: { name: true } }), db.scorecardSnapshot.findFirst({ where: { organizationId: ctx.orgId, month } })]);
  const organization = org?.name ?? "";
  if (snap) {
    const rows = parseSnapshot(snap.data);
    if (!rows) throw new BusinessError("This frozen month cannot be read. Nothing was changed; tell support.");
    return { organization, month, previousMonth: previousMonth(month), frozen: { at: snap.frozenAt.toISOString(), by: snap.frozenBy }, rows: restrictFor(ctx, rows) };
  }
  return { organization, month, previousMonth: previousMonth(month), frozen: null, rows: await liveRows(ctx, month, today) };
}

/** The months already frozen, newest first (just the month and who and when). */
export async function frozenMonths(ctx: Ctx) {
  assertCan(ctx, "analytics.view");
  const rows = await db.scorecardSnapshot.findMany({ where: { organizationId: ctx.orgId }, select: { month: true, frozenAt: true, frozenBy: true }, orderBy: { month: "desc" }, take: 60 });
  return rows.map((r) => ({ month: r.month, at: r.frozenAt.toISOString(), by: r.frozenBy }));
}

/**
 * Freezes a month: the rows as they stand now are stored and shown for ever. Needs the HR investment right. Only a month that has ended can be frozen (a half-finished month would be kept for ever),
 * only once, and only by someone who can read survey results, so that engagement is in the frozen rows.
 */
export async function freezeScorecard(ctx: Ctx, monthInput: string, today: string = iso(todayUtc())) {
  assertCan(ctx, "analytics.view");
  assertCan(ctx, "hr.investment.manage");
  const month = parseMonth(monthInput);
  if (!month) throw new BusinessError(BAD_MONTH);
  if (monthBounds(month).to >= today) throw new BusinessError("A month can be frozen only after it has ended.");
  if (!canReadSurveyResults(ctx)) throw new BusinessError("Freezing needs access to survey results, so that engagement is part of the frozen month.");
  const existing = await db.scorecardSnapshot.findFirst({ where: { organizationId: ctx.orgId, month }, select: { id: true } });
  if (existing) throw new BusinessError("This month is already frozen. A frozen month cannot be changed.");
  const rows = await liveRows(ctx, month, today);
  let id: string;
  try {
    const s = await db.scorecardSnapshot.create({ data: { organizationId: ctx.orgId, month, data: JSON.parse(JSON.stringify(serialiseSnapshot(month, rows))), frozenBy: ctx.name, frozenByUserId: ctx.userId } });
    id = s.id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new BusinessError("This month is already frozen. A frozen month cannot be changed.");
    throw e;
  }
  await logAudit(ctx, { action: "SCORECARD_FREEZE", entity: "ScorecardSnapshot", entityId: id, newValue: { month, figures: rows.length } });
  return { month, figures: rows.length };
}
