"use server";
import { actFor } from "./_run";
import * as setting from "@/server/services/minimum-wage-setting";
import * as approver from "@/server/services/minimum-wage-approver";
const act = actFor("minimum-wage.ts");

const PATHS = ["/settings/minimum-wage"];
const str = (x: unknown) => (typeof x === "string" ? x.trim() : "");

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

/** A different person who may approve (the Company Administrator by role, or a named approver) approves or declines. Only approval changes the setting. Who may decide is the service's rule: it refuses anyone who holds neither the role right nor a grant that counts today. */
export async function decideMinimumWageChangeAction(id: string, decision: string, reason?: string) {
  return act(
    "payroll.view",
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

/** The bureau that looks after this company names one of its users as an approver, for the company in context. The owner-of-the-register rule is the service's: the company's own Company Administrator is refused there. */
export async function grantMinimumWageApproverAction(v: Record<string, unknown>) {
  return act(
    "bureau.manage",
    async (ctx) => {
      await approver.grantMinimumWageApprover(ctx, { clientOrgId: ctx.orgId, userId: str(v.userId), reason: str(v.reason), endsOn: str(v.endsOn) });
      return { message: "Named. From now until the end date this person may approve or decline a request to switch the requirement off." };
    },
    PATHS,
  );
}

/** Ends a named approver's right now, with a reason; the record is kept. */
export async function revokeMinimumWageApproverAction(grantId: string, reason?: string) {
  return act(
    "bureau.manage",
    async (ctx) => {
      await approver.revokeMinimumWageApprover(ctx, grantId, reason ?? "");
      return { message: "Revoked. This person can no longer decide a request." };
    },
    PATHS,
  );
}
