/**
 * Payroll controls, phase A1 (docs/plans/payroll-controls-plan.md): the history of a payroll run's statuses.
 *
 * Every time a run moves from one status to another, one row is added saying from what, to what, WHO did it (user id, and their name as it was at the time) and, when
 * there is one, why. The rows can never be changed or removed (a database trigger refuses it), so a screen that says "Approved" or "Paid" can always show the named person
 * who did it. Nothing here changes a pay figure, a tax, a deduction or any rule about who may do what: it only records.
 *
 * Written in the same transaction as the status change wherever the change itself runs in one, so a status never changes without its entry.
 */
import type { RunStatus } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { assertCan, BusinessError, db, type Tx } from "./_base";

export type RunStatusChange = { runId: string; from: RunStatus | null; to: RunStatus; reason?: string | null };

/** Adds one entry to a run's history. Pass the transaction the status change runs in. */
export async function recordRunStatus(tx: Tx, ctx: Ctx, c: RunStatusChange) {
  return tx.runStatusEvent.create({
    data: { organizationId: ctx.orgId, runId: c.runId, fromStatus: c.from, toStatus: c.to, byUserId: ctx.userId, byName: ctx.name, reason: c.reason?.trim() || null },
  });
}

/** A run's history, oldest first. Only for people who may see payroll, and only for their own company's runs. */
export async function listRunStatusEvents(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.view");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true } });
  if (!run) throw new BusinessError("Payroll run not found.");
  return db.runStatusEvent.findMany({ where: { runId, organizationId: ctx.orgId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}
