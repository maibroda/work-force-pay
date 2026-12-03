"use server";
import { actFor } from "./_run";
import * as ra from "@/server/services/recruitment-analytics";
const act = actFor("recruitment-costs.ts");

type V = Record<string, unknown>;
const PAGES = ["/hr/requisitions", "/analytics/recruitment"];
const str = (x: unknown) => (typeof x === "string" ? x : undefined);

/** HR adds one cash cost to a requisition (HR analytics A4). Staff time and salaries are not recorded. */
export async function addRecruitmentCostAction(requisitionId: string, v: V) {
  return act("hr.manage", async (ctx) => {
    await ra.addRecruitmentCost(ctx, { requisitionId, category: str(v.category) as never, amount: str(v.amount) ?? "", incurredOn: str(v.incurredOn) ?? "", note: str(v.note) });
    return { message: "Cost recorded." };
  }, PAGES);
}

export async function voidRecruitmentCostAction(id: string, reason?: string) {
  return act("hr.manage", async (ctx) => {
    await ra.voidRecruitmentCost(ctx, id, reason ?? "");
    return { message: "Cost line voided." };
  }, PAGES);
}
