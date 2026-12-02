"use server";
import { actFor } from "./_run";
import * as pa from "@/server/services/policy-activation";
const act = actFor("policy-activation.ts");

const PATHS = ["/compliance", "/compliance/activation", "/payroll/hourly-pay"];

/** The founder marks the company as a production company (or takes the mark off), with a reason. */
export async function setProductionFlagAction(on: boolean, reason?: string) {
  return act(
    "policy.production.set",
    async (ctx) => {
      await pa.setProductionFlag(ctx, on, reason ?? "");
      return { message: on ? "This company is marked as a production company: the activation gate now guards it." : "The production mark is taken off this company." };
    },
    PATHS,
  );
}

/** Someone with the settings right asks for a switch to be turned on in a production company. It switches nothing by itself. */
export async function requestActivationAction(kind: string, reason?: string) {
  return act(
    "settings.manage",
    async (ctx) => {
      await pa.requestActivation(ctx, kind as never, reason ?? "");
      return { message: "The request is made. A second person, granted the right, has to approve it before anything is switched on." };
    },
    PATHS,
  );
}

/** A different person, granted the right to approve, approves or declines the request. Approving looks at the legal reviews again. */
export async function decideActivationAction(id: string, decision: string, reason?: string) {
  return act(
    "policy.view",
    async (ctx) => {
      const d = decision === "APPROVE" ? "APPROVE" : "DECLINE";
      await pa.decideActivation(ctx, id, d, reason ?? "");
      return { message: d === "APPROVE" ? "The request is approved and the switch is on." : "The request is declined. Nothing was switched on." };
    },
    PATHS,
  );
}
