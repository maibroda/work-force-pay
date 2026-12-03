"use server";
import { actFor } from "./_run";
import * as mt from "@/server/services/metric-targets";
const act = actFor("analytics-targets.ts");

type V = Record<string, unknown>;
const str = (x: unknown) => (typeof x === "string" ? x : undefined);

/** Sets a target for an analytics metric from a day (HR analytics A4; the productivity metrics from A5). Every target is kept as history. */
export async function setMetricTargetAction(v: V) {
  return act("metric.target.manage", async (ctx) => {
    await mt.setMetricTarget(ctx, { metricId: str(v.metricId) ?? "", value: str(v.value) ?? "", effectiveFrom: str(v.effectiveFrom) ?? "", note: str(v.note) });
    return { message: "Target saved." };
  }, ["/analytics/recruitment", "/analytics/productivity"]);
}
