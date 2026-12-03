/**
 * HR analytics, PIECE A4 (the founder's choices of 2026-12-03): targets for analytics metrics. One effective-dated row per change, never edited or deleted, so a month's figure is always compared with
 * the target that was in force on its last day. A4 wires the four recruitment metrics to it; later pieces add the others. A target is a number to compare with: it changes no record and says nothing about why a figure moved.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { PRODUCTIVITY_REGISTRY } from "@/lib/productivity-metrics";
import { RECRUITMENT_REGISTRY } from "@/lib/recruitment-metrics";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";

/**
 * The metrics that have a target, with their units: the four recruitment metrics (A4) and the productivity metrics that have a better direction (A5). Overtime hours is neutral, so it has none, and shift fulfilment
 * cannot be worked out yet, so a target for it would never be compared with anything.
 */
export const TARGETABLE_METRICS = Object.fromEntries([
  ...Object.values(RECRUITMENT_REGISTRY).map((m) => [m.id, m.unit]),
  ...Object.values(PRODUCTIVITY_REGISTRY).filter((m) => m.betterWhen !== "neutral" && m.id !== "shift-fulfilment").map((m) => [m.id, m.unit]),
]) as Record<string, "days" | "naira" | "percent">;

const targetSchema = z.object({
  metricId: z.string().refine((s) => s in TARGETABLE_METRICS, "That metric has no target in this version."),
  value: z.union([z.string(), z.number()]),
  effectiveFrom: z.string().refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(d(s)) === s, "Enter the day the target starts as a real date, like 2026-01-01."),
  note: z
    .string()
    .trim()
    .max(200, "The note can be at most 200 characters.")
    .optional()
    .transform((v) => (v ? v : undefined)),
});

/** Sets a target from a day. Refuses a second target on the same day; a correction is a new target from a later day. */
export async function setMetricTarget(ctx: Ctx, raw: z.input<typeof targetSchema>) {
  assertCan(ctx, "metric.target.manage");
  const v = targetSchema.parse(raw);
  const text = String(v.value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new BusinessError("A target must be a positive number with at most two decimal places.");
  const n = Number(text);
  if (n <= 0) throw new BusinessError("A target must be above zero.");
  if (TARGETABLE_METRICS[v.metricId] === "percent" && n > 100) throw new BusinessError("A percentage target can't be more than 100.");
  const existing = await db.metricTarget.findFirst({ where: { organizationId: ctx.orgId, metricId: v.metricId, effectiveFrom: d(v.effectiveFrom) }, select: { id: true } });
  if (existing) throw new BusinessError("A target already starts on that day for this metric. Choose a later day.");
  return db.$transaction(async (tx) => {
    const t = await tx.metricTarget.create({
      data: { organizationId: ctx.orgId, metricId: v.metricId, value: text, effectiveFrom: d(v.effectiveFrom), note: v.note ?? null, setBy: ctx.name, setByUserId: ctx.userId },
    });
    await logAudit(ctx, { action: "METRIC_TARGET_SET", entity: "MetricTarget", entityId: t.id, newValue: { metricId: v.metricId, value: text, effectiveFrom: v.effectiveFrom } }, tx);
    return t;
  });
}

/** Every target ever set, newest start day first. */
export async function listMetricTargets(ctx: Ctx) {
  assertCan(ctx, "analytics.view");
  const rows = await db.metricTarget.findMany({ where: { organizationId: ctx.orgId }, orderBy: [{ metricId: "asc" }, { effectiveFrom: "desc" }] });
  return rows.map((t) => ({ id: t.id, metricId: t.metricId, value: Number(t.value.toString()), effectiveFrom: iso(t.effectiveFrom), note: t.note, setBy: t.setBy, createdAt: t.createdAt }));
}
