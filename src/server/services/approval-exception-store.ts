/**
 * Ending sole-operator exceptions (payroll governance step 3b). Kept apart from sole-operator.ts so that the places that must end an exception (a second payroll user becoming
 * active, a change of Tenant Owner, a payroll being recalculated or sent back) can use it without importing the rest of the exception logic.
 *
 * Two kinds of ending:
 *  - an ACTIVE exception that was never used is REVOKED (it no longer grants anything);
 *  - a USED exception whose approval is withdrawn (the payroll is sent back) is closed: the record stays, the live key is cleared so a new exception can be asked for, and its
 *    follow-up review, if still outstanding, is CANCELLED because the approval it was for no longer stands.
 */
import type { Ctx } from "@/lib/auth/context";
import { db, type Tx } from "./_base";
import { logAudit } from "./audit";

/** Revokes this company's unused exceptions, or only those for one payroll. Returns how many. */
export async function revokeActiveExceptions(ctx: Ctx, why: string, opts: { runId?: string; tx?: Tx } = {}): Promise<number> {
  const c = opts.tx ?? db;
  const rows = await c.approvalException.findMany({ where: { organizationId: ctx.orgId, status: "ACTIVE", ...(opts.runId ? { runId: opts.runId } : {}) }, select: { id: true, runId: true } });
  for (const r of rows) {
    await c.approvalException.update({
      where: { id: r.id },
      data: { status: "REVOKED", live: null, revokedAt: new Date(), revokedBy: ctx.name, revokedByUserId: ctx.userId, revokeReason: why },
    });
    await logAudit(ctx, { action: "APPROVAL_EXCEPTION_REVOKED", entity: "PayrollRun", entityId: r.runId, newValue: { exceptionId: r.id }, reason: why }, opts.tx);
  }
  return rows.length;
}

/** The payroll is being recalculated or sent back: its unused exception is revoked and an approval given under one is withdrawn. */
export async function withdrawExceptionsForRun(ctx: Ctx, runId: string, why: string, tx: Tx): Promise<void> {
  await revokeActiveExceptions(ctx, why, { runId, tx });
  const used = await tx.approvalException.findMany({ where: { organizationId: ctx.orgId, runId, status: "USED", live: true }, select: { id: true, reviewStatus: true } });
  for (const e of used) {
    await tx.approvalException.update({ where: { id: e.id }, data: { live: null, ...(e.reviewStatus === "OUTSTANDING" ? { reviewStatus: "CANCELLED" } : {}) } });
    await logAudit(ctx, { action: "APPROVAL_EXCEPTION_WITHDRAWN", entity: "PayrollRun", entityId: runId, newValue: { exceptionId: e.id }, reason: why }, tx);
  }
}
