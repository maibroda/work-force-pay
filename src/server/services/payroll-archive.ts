/**
 * Archiving of payrolls when an accounting period is closed (payroll governance step 4b, docs/plans/payroll-governance-plan.md). The rules are in lib/payroll/archiving.ts.
 *
 *  • The close of an accounting period is checked first: for a company with the payroll controls on, every posted payroll whose pay period ends inside it has to be Reconciled
 *    or covered by an approved waiver, and no critical finding may be open (for any company).
 *  • In the same transaction as the authorised close (the approve permission, never the person who soft closed it), every payroll that qualifies is archived: who, when and
 *    which accounting period are recorded on the payroll, in its status history and in the audit log. A payroll that does not qualify is left exactly as it was.
 *  • Reopening the accounting period (the reopen permission, with a reason) puts its archived payrolls back to the status they had, and says why in their history.
 *
 * Nothing is deleted and no figure changes. An archived payroll is read-only: the database refuses any change to it other than that reopening.
 */
import type { RunStatus } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { archiveVerdict, payrollCloseChecks } from "@/lib/payroll/archiving";
import type { CloseCheck } from "@/lib/period-close";
import { runStatusesFrom, runStatusRank } from "@/lib/run-status";
import { BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { payrollReviewRequired } from "./payroll-controls";
import { paymentStateOfRun } from "./payroll-tie-out";
import { recordRunStatus } from "./run-status";

type PeriodFacts = { id: string; name: string; startDate: Date; endDate: Date };
type Client = Tx | typeof db;

/** The posted payrolls whose pay period ends inside the accounting period (the same rule the period close uses for payroll), with what decides their fate. */
async function postedRunsOf(orgId: string, period: PeriodFacts, client: Client) {
  return client.payrollRun.findMany({
    where: { organizationId: orgId, status: { in: runStatusesFrom("LOCKED") }, period: { endDate: { gte: period.startDate, lte: period.endDate } } },
    select: {
      id: true,
      status: true,
      runNumber: true,
      period: { select: { name: true } },
      reconciliationWaivers: { where: { status: "APPROVED", live: true }, select: { id: true } },
      reconciliationFindings: { where: { status: "OPEN" }, select: { id: true } },
    },
    orderBy: [{ period: { endDate: "asc" } }, { runNumber: "asc" }],
  });
}
const labelOf = (r: { period: { name: string }; runNumber: number }) => `${r.period.name} run ${r.runNumber}`;

/** The payroll checks shown in the close centre and enforced at the close. */
export async function payrollChecksForClose(orgId: string, period: PeriodFacts, client: Client = db): Promise<CloseCheck[]> {
  const [runs, controlsOn] = await Promise.all([postedRunsOf(orgId, period, client), payrollReviewRequired(orgId, client)]);
  return payrollCloseChecks(
    runs.map((r) => ({ label: labelOf(r), status: r.status, waiverApproved: r.reconciliationWaivers.length > 0, openCriticalFindings: r.reconciliationFindings.length })),
    controlsOn,
  );
}

export type ArchiveOutcome = { archived: Array<{ runId: string; label: string }>; left: Array<{ runId: string; label: string; reason: string }> };

/** Archives every payroll of the period that qualifies, inside the transaction of the close. The others are left as they are, with the reason. */
export async function archiveEligibleRuns(ctx: Ctx, tx: Tx, period: PeriodFacts): Promise<ArchiveOutcome> {
  const outcome: ArchiveOutcome = { archived: [], left: [] };
  const runs = await postedRunsOf(ctx.orgId, period, tx);
  for (const r of runs) {
    const label = labelOf(r);
    if (runStatusRank(r.status) >= runStatusRank("ARCHIVED")) continue; // archived already
    const verdict = archiveVerdict({
      status: r.status,
      paymentState: await paymentStateOfRun(ctx.orgId, r.id, tx),
      waiverApproved: r.reconciliationWaivers.length > 0,
      openCriticalFindings: r.reconciliationFindings.length,
    });
    if (!verdict.eligible) {
      outcome.left.push({ runId: r.id, label, reason: verdict.reason });
      continue;
    }
    const moved = await tx.payrollRun.updateMany({
      where: { id: r.id, organizationId: ctx.orgId, status: r.status },
      data: { status: "ARCHIVED", archivedAt: new Date(), archivedBy: ctx.name, archivedByUserId: ctx.userId, archivedPeriodId: period.id },
    });
    if (moved.count !== 1) {
      outcome.left.push({ runId: r.id, label, reason: "It changed while the period was being closed." });
      continue;
    }
    await recordRunStatus(tx, ctx, { runId: r.id, from: r.status, to: "ARCHIVED", reason: `${period.name} was closed` });
    await logAudit(
      ctx,
      { action: "PAYROLL_ARCHIVED", entity: "PayrollRun", entityId: r.id, oldValue: { status: r.status }, newValue: { status: "ARCHIVED", accountingPeriod: period.name, waived: r.reconciliationWaivers.length > 0 } },
      tx,
    );
    outcome.archived.push({ runId: r.id, label });
  }
  return outcome;
}

/** Puts the payrolls archived by the close of this accounting period back to the status they had, when it is reopened. Returns how many. */
export async function reopenArchivedRuns(ctx: Ctx, tx: Tx, period: { id: string; name: string }, reason: string): Promise<number> {
  const runs = await tx.payrollRun.findMany({ where: { organizationId: ctx.orgId, status: "ARCHIVED", archivedPeriodId: period.id }, select: { id: true } });
  for (const r of runs) {
    const archivedEvent = await tx.runStatusEvent.findFirst({ where: { runId: r.id, toStatus: "ARCHIVED" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    const back: RunStatus | null | undefined = archivedEvent?.fromStatus;
    if (!back) throw new BusinessError("A payroll archived by this period has no record of the status it had before, so it cannot be put back. Nothing was changed.");
    const moved = await tx.payrollRun.updateMany({
      where: { id: r.id, organizationId: ctx.orgId, status: "ARCHIVED", archivedPeriodId: period.id },
      data: { status: back, archivedAt: null, archivedBy: null, archivedByUserId: null, archivedPeriodId: null },
    });
    if (moved.count !== 1) throw new BusinessError("A payroll archived by this period changed while it was being reopened. Open it again.");
    await recordRunStatus(tx, ctx, { runId: r.id, from: "ARCHIVED", to: back, reason: `${period.name} was reopened: ${reason.trim()}` });
    await logAudit(ctx, { action: "PAYROLL_UNARCHIVED", entity: "PayrollRun", entityId: r.id, oldValue: { status: "ARCHIVED" }, newValue: { status: back, accountingPeriod: period.name }, reason }, tx);
  }
  return runs.length;
}
