"use server";
import { actFor, s } from "./_run";
import * as mr from "@/server/services/module-requests";
const act = actFor("module-requests.ts");

type V = Record<string, unknown>;
const PATHS = ["/settings/subscription", "/settings/module-requests"];

/** The company administrator asks for a module. Nothing changes until platform staff decide. */
export async function requestModuleAction(v: V) {
  return act("subscription.request", async (ctx) => {
    await mr.requestModule(ctx, { moduleKey: s(v.moduleKey) ?? "", message: s(v.message) ?? "" });
    return { message: "Your request has been sent. Nothing changes until it has been decided; the answer will show on this page." };
  }, PATHS);
}

/** Only the person who asked can take it back (the service checks it again). */
export async function withdrawModuleRequestAction(id: string) {
  return act("subscription.request", async (ctx) => {
    await mr.withdrawModuleRequest(ctx, id);
    return { message: "Request withdrawn." };
  }, PATHS);
}

/** Platform staff, or a bureau for its own client: the service decides who may decide which company's request. */
export async function decideModuleRequestAction(id: string, decision: "APPROVE" | "DECLINE", note?: string) {
  return act(undefined, async (ctx) => {
    await mr.decideModuleRequest(ctx, id, decision, note ?? "");
    return { message: decision === "APPROVE" ? "Approved: the module has been added to the company's subscription." : "Declined: the company can read your reason." };
  }, PATHS);
}
