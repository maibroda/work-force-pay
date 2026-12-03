"use server";
import { actFor } from "./_run";
import * as hi from "@/server/services/hr-investment";
const act = actFor("hr-investment.ts");

type V = Record<string, unknown>;
const PAGES = ["/analytics/hr-investment"];
const str = (x: unknown) => (typeof x === "string" ? x : undefined);

/** HR records one company-wide benefit or welfare cost (HR analytics A6). No person is named. */
export async function addBenefitCostAction(v: V) {
  return act("hr.investment.manage", async (ctx) => {
    await hi.addBenefitCost(ctx, { category: str(v.category) as never, amount: str(v.amount) ?? "", incurredOn: str(v.incurredOn) ?? "", note: str(v.note), initiativeId: str(v.initiativeId) });
    return { message: "Cost recorded." };
  }, PAGES);
}

export async function voidBenefitCostAction(id: string, reason?: string) {
  return act("hr.investment.manage", async (ctx) => {
    await hi.voidBenefitCost(ctx, id, reason ?? "");
    return { message: "Cost line voided." };
  }, PAGES);
}

/** HR starts an initiative measured by a figure the system works out; the baseline is frozen from the month before it starts. */
export async function createInitiativeAction(v: V) {
  return act("hr.investment.manage", async (ctx) => {
    await hi.createInitiative(ctx, { name: str(v.name) ?? "", purpose: str(v.purpose), metricId: str(v.metricId) ?? "", startDate: str(v.startDate) ?? "", targetValue: str(v.targetValue) ?? "" });
    return { message: "Initiative started." };
  }, PAGES);
}

/** HR closes an initiative as completed. The baseline and the target are never changed. */
export async function completeInitiativeAction(id: string) {
  return act("hr.investment.manage", async (ctx) => {
    await hi.closeInitiative(ctx, id, { status: "COMPLETED" });
    return { message: "Initiative completed." };
  }, PAGES);
}

/** HR cancels an initiative, with a reason. */
export async function cancelInitiativeAction(id: string, reason?: string) {
  return act("hr.investment.manage", async (ctx) => {
    await hi.closeInitiative(ctx, id, { status: "CANCELLED", note: reason });
    return { message: "Initiative cancelled." };
  }, PAGES);
}
