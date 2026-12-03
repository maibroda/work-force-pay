"use server";
import { actFor } from "./_run";
import * as al from "@/server/services/analytics-alerts";
import * as sc from "@/server/services/scorecard";
const act = actFor("analytics-alerts.ts");

type V = Record<string, unknown>;
const PAGES = ["/analytics/alerts", "/analytics/scorecard"];
const str = (x: unknown) => (typeof x === "string" ? x : undefined);

/** Checks a month's figures against their targets and raises an alert for each one that misses (HR analytics A7). Safe to repeat: it only adds. */
export async function checkAlertsAction(month: string) {
  return act("metric.target.manage", async (ctx) => {
    const r = await al.raiseAlerts(ctx, month);
    return { message: r.raised ? `${r.raised} new alert${r.raised === 1 ? "" : "s"} raised.` : "No new alerts: every figure that misses its target already has one." };
  }, PAGES);
}

/** Gives an alert an owner, a due day, a status and a note. Resolving or dismissing needs a note. */
export async function updateAlertAction(id: string, v: V) {
  return act("metric.target.manage", async (ctx) => {
    await al.updateAlert(ctx, id, {
      status: str(v.status) as never,
      ownerUserId: v.ownerUserId === null ? null : str(v.ownerUserId) || undefined,
      dueOn: v.dueOn === null ? null : str(v.dueOn) || undefined,
      note: v.note === null ? null : str(v.note),
    });
    return { message: "Alert updated." };
  }, PAGES);
}

/** Freezes a finished month of the scorecard: the figures are kept exactly as they are now. It cannot be undone. */
export async function freezeScorecardAction(month: string) {
  return act("hr.investment.manage", async (ctx) => {
    await sc.freezeScorecard(ctx, month);
    return { message: "Month frozen." };
  }, PAGES);
}

/** Reopens a resolved or dismissed alert. */
export async function reopenAlertAction(id: string) {
  return act("metric.target.manage", async (ctx) => {
    await al.updateAlert(ctx, id, { status: "OPEN" });
    return { message: "Alert reopened." };
  }, PAGES);
}
