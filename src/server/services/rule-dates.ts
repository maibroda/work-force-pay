/** The dates a statutory rule version may start on, read against the company's payroll periods. Kept apart so the rules service and the bureau's library can both use it. */
import { backdateProblem } from "@/lib/payroll/setup-readiness";
import { BusinessError, type Tx } from "./_base";

/** The periods whose payroll is approved or further: no rule added now may apply to them. */
export async function frozenPeriods(tx: Tx, orgId: string) {
  const rows = await tx.payrollPeriod.findMany({ where: { organizationId: orgId, status: { in: ["APPROVED", "LOCKED", "PAID", "CLOSED"] } }, select: { name: true, startDate: true, endDate: true } });
  return rows.map((p) => ({ name: p.name, start: p.startDate, end: p.endDate }));
}

/**
 * Stops a new version dated back into an approved month (see backdateProblem). A company's FIRST version of a rule is let through: there is no earlier figure on file for it to contradict,
 * and refusing it could leave a company with no rule it is able to add.
 */
export async function assertNotBackdated(tx: Tx, orgId: string, from: Date, earlierVersions: number) {
  if (!earlierVersions) return;
  const problem = backdateProblem(await frozenPeriods(tx, orgId), from);
  if (problem) throw new BusinessError(problem);
}
