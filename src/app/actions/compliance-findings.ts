"use server";
import { actFor } from "./_run";
import * as cf from "@/server/services/compliance-findings";
const act = actFor("compliance-findings.ts");

const PATHS = ["/compliance", "/compliance/findings"];
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** A payroll, finance or administrator person gives a compliance finding an owner and sets its follow-up status. Tracking only: it never clears the finding or unblocks the payroll. */
export async function updateComplianceFindingAction(issueId: string, v: Record<string, unknown>) {
  return act(
    "policy.findings.manage",
    async (ctx) => {
      await cf.updateComplianceFinding(ctx, issueId, { assignToUserId: typeof v.assignTo === "string" ? v.assignTo : undefined, followUp: text(v.followUp), note: text(v.note) });
      return { message: "The follow-up is saved. It does not clear the finding: that happens when the payroll is calculated again with the policy approved." };
    },
    PATHS,
  );
}
