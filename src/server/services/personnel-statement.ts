/**
 * THE PERSONNEL EARNINGS AND PAYMENT STATEMENT (docs/plans/phase-e-invoicing.md, E1): per person, per contract, for one payroll run, from the allocations the
 * payroll calculated. READ-ONLY: it changes no figure and writes nothing (the report export route records the download, like every report). Needs payroll.view.
 * Company-scoped: a run of another company is "not found". Marked CALCULATED, NOT APPROVED until the payroll is approved. It carries no bank, tax or ID number,
 * no employer cost and no client billing.
 */
import type { Ctx } from "@/lib/auth/context";
import { statementRows, statementStatus, statementTotals } from "@/lib/personnel-statement";
import { assertCan, BusinessError, db } from "./_base";
import { resolveRun } from "./reports";

export async function personnelStatement(ctx: Ctx, runId: string | undefined, opts: { clientId?: string } = {}) {
  assertCan(ctx, "payroll.view");
  const run = await resolveRun(ctx, runId);
  if (!run) {
    if (runId) throw new BusinessError("Payroll run not found.");
    return null;
  }
  const status = statementStatus(run.status, run.approvedAt);
  const allocations = await db.payrollAllocation.findMany({
    where: { organizationId: ctx.orgId, runId: run.id, contractId: { not: null }, ...(opts.clientId ? { contract: { clientId: opts.clientId } } : {}) },
    select: {
      employeeId: true,
      days: true,
      grossAmount: true,
      overtimeAmount: true,
      netAmount: true,
      record: { select: { employeeNumber: true, employeeName: true } },
      contract: { select: { id: true, contractNumber: true, name: true, client: { select: { name: true } } } },
    },
  });
  const rows = statementRows(
    allocations.map((a) => ({
      contractId: a.contract!.id,
      contractNumber: a.contract!.contractNumber,
      contractName: a.contract!.name,
      clientName: a.contract!.client.name,
      employeeId: a.employeeId,
      employeeNumber: a.record.employeeNumber,
      employeeName: a.record.employeeName,
      days: a.days,
      gross: a.grossAmount,
      overtime: a.overtimeAmount,
      net: a.netAmount,
    })),
    status.label,
  );
  return { run, status, rows, totals: statementTotals(rows) };
}
