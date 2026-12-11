/**
 * What happens to a payroll's reconciliation waiver when the payroll is genuinely tied out (payroll governance step 4a).
 *
 * Called from the tie-out (payroll-tie-out.ts) inside the same transaction that makes the payroll Reconciled. An approved waiver's follow-up is done and the waiver is no longer
 * "live" (the payroll is Reconciled, so there is nothing left to waive); a waiver still waiting for a decision is withdrawn, because it is no longer needed. Nothing is deleted.
 * This file imports nothing from the waiver or the tie-out, so the tie-out can use it.
 */
import type { Ctx } from "@/lib/auth/context";
import type { Tx } from "./_base";
import { logAudit } from "./audit";

export async function completeWaiverFollowUps(ctx: Ctx, runId: string, tx: Tx, now: Date = new Date()): Promise<void> {
  const approved = await tx.reconciliationWaiver.findMany({ where: { organizationId: ctx.orgId, runId, status: "APPROVED", followUpStatus: "OPEN" }, select: { id: true } });
  for (const w of approved) {
    await tx.reconciliationWaiver.update({ where: { id: w.id }, data: { followUpStatus: "DONE", followUpDoneAt: now, live: null } });
    await logAudit(ctx, { action: "RECONCILIATION_WAIVER_FOLLOW_UP_DONE", entity: "PayrollRun", entityId: runId, newValue: { waiverId: w.id }, reason: "The payroll was tied out." }, tx);
  }
  const waiting = await tx.reconciliationWaiver.findMany({ where: { organizationId: ctx.orgId, runId, status: "REQUESTED" }, select: { id: true } });
  for (const w of waiting) {
    await tx.reconciliationWaiver.update({ where: { id: w.id }, data: { status: "WITHDRAWN", live: null, decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: now, decisionNote: "The payroll was tied out, so the waiver is no longer needed." } });
    await logAudit(ctx, { action: "RECONCILIATION_WAIVER_WITHDRAWN", entity: "PayrollRun", entityId: runId, newValue: { waiverId: w.id }, reason: "The payroll was tied out." }, tx);
  }
}
