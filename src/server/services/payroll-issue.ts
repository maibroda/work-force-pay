/**
 * The Issue step (docs/plans/payroll-issue-step.md). Approval authorises a payroll; ISSUE releases its payslips and register to the employees and the client.
 * Separate permission (`payroll.issue`), separate audit entry (`PAYSLIPS_ISSUED`). It changes no figure: it sets three fields on the run, once.
 * There is no "un-issue": a payslip that has been read or emailed cannot be recalled, so a mistake is corrected with a supplementary payroll, as it always was.
 */
import type { Ctx } from "@/lib/auth/context";
import { issuedSentence, isIssued, issueProblem } from "@/lib/payroll/issue";
import { runStatusesFrom } from "@/lib/run-status";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";

export async function issuePayslips(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.issue");
  const run = await db.payrollRun.findFirst({
    where: { id: runId, organizationId: ctx.orgId },
    select: { id: true, status: true, type: true, runNumber: true, approvedByUserId: true, payslipsIssuedAt: true, payslipsIssuedBy: true },
  });
  if (!run) throw new BusinessError("Payroll run not found.");
  if (isIssued(run)) throw new BusinessError(`Already issued. ${issuedSentence(run)}`);
  const problem = issueProblem(run);
  if (problem) throw new BusinessError(problem);
  await db.$transaction(async (tx) => {
    // the guard is in the update itself, so two people pressing Issue together still issue it once
    const done = await tx.payrollRun.updateMany({
      where: { id: runId, organizationId: ctx.orgId, payslipsIssuedAt: null, status: { in: runStatusesFrom("APPROVED") } },
      data: { payslipsIssuedAt: new Date(), payslipsIssuedBy: ctx.name, payslipsIssuedByUserId: ctx.userId },
    });
    if (done.count !== 1) throw new BusinessError("This payroll was just issued or changed. Reload the page and check.");
    const payslips = await tx.payrollRecord.count({ where: { runId, organizationId: ctx.orgId } });
    // ids and counts only: no name, no amount. alsoApprovedIt records the small-company case, where one person holds both rights
    await logAudit(ctx, { action: "PAYSLIPS_ISSUED", entity: "PayrollRun", entityId: runId, newValue: { payslips, runNumber: run.runNumber, type: run.type, alsoApprovedIt: run.approvedByUserId === ctx.userId } }, tx);
  });
}
