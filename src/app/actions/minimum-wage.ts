"use server";
import { actFor } from "./_run";
import * as setting from "@/server/services/minimum-wage-setting";
const act = actFor("minimum-wage.ts");

const PATHS = ["/settings/minimum-wage"];

/** Someone with the settings right asks for the statutory minimum wage requirement to be switched OFF for this company. Nothing changes until a different person with the approve right approves. */
export async function requestMinimumWageOffAction(reason?: string) {
  return act(
    "settings.manage",
    async (ctx) => {
      await setting.requestMinimumWageOff(ctx, reason ?? "");
      return { message: "The request is made. A different Company Administrator has to approve it before the requirement is switched off." };
    },
    PATHS,
  );
}

/** A different person who holds the approve right approves or declines. Only approval changes the setting. The right is checked here and again in the service. */
export async function decideMinimumWageChangeAction(id: string, decision: string, reason?: string) {
  return act(
    "minimumwage.setting.approve",
    async (ctx) => {
      const d = decision === "APPROVE" ? "APPROVE" : "DECLINE";
      await setting.decideMinimumWageChange(ctx, id, d, reason ?? "");
      return { message: d === "APPROVE" ? "Approved. The minimum wage requirement is now switched off for this company." : "Declined. The requirement stays on." };
    },
    PATHS,
  );
}

/** Switches the requirement back ON: direct, with a reason, and kept as a record. */
export async function switchMinimumWageOnAction(reason?: string) {
  return act(
    "settings.manage",
    async (ctx) => {
      await setting.switchMinimumWageOn(ctx, reason ?? "");
      return { message: "The minimum wage requirement is switched back on." };
    },
    PATHS,
  );
}
