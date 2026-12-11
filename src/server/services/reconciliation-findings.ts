/**
 * Critical findings, and what they block (payroll governance step 4a, docs/plans/payroll-governance-plan.md).
 *
 * A critical finding is raised on a payroll when something is wrong in a way no reconciliation should paper over: suspected fraud, a duplicate payment, an unauthorised banking change,
 * an unexplained payment discrepancy, or payroll data manipulation. The five categories are fixed centrally (src/lib/payroll/reconciliation-waiver.ts and a check in the database),
 * not a company setting. While a finding is OPEN it blocks the payroll's waiver, its tie-out (so it cannot become Reconciled) and, in the next step, its archiving. It is resolved only
 * with a written resolution, and never by the person who raised it. Findings are never deleted or rewritten (a database trigger refuses it).
 *
 * This file imports nothing from the waiver or the tie-out, so both can use it.
 */
import type { Ctx } from "@/lib/auth/context";
import { isCriticalCategory } from "@/lib/payroll/reconciliation-waiver";
import { koboToString, MoneyError, toKobo } from "@/lib/money-exact";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

const NOT_FOUND = "Payroll run not found.";

/** The critical findings still open on this payroll of this company. */
export async function openCriticalFindings(orgId: string, runId: string, client: Tx | typeof db = db) {
  return client.reconciliationFinding.findMany({ where: { organizationId: orgId, runId, status: "OPEN" }, orderBy: { raisedAt: "asc" } });
}

/** Every finding on this payroll, open or resolved, oldest first. */
export async function findingsForRun(orgId: string, runId: string) {
  return db.reconciliationFinding.findMany({ where: { organizationId: orgId, runId }, orderBy: { raisedAt: "asc" } });
}

/** Refuses, in plain words, while any critical finding is open on the payroll. */
export async function assertNoOpenCriticalFindings(orgId: string, runId: string, client: Tx | typeof db = db) {
  const open = await openCriticalFindings(orgId, runId, client);
  if (open.length) throw new BusinessError(`This payroll has ${open.length} open critical finding${open.length === 1 ? "" : "s"}. ${open.length === 1 ? "It has" : "They have"} to be resolved first.`);
}

/** Anyone who handles payroll may raise a critical finding. Raising only ever blocks: it changes no figure and no status. */
export async function raiseFinding(ctx: Ctx, runId: string, category: string, description: string, amount: string | null) {
  assertCan(ctx, "reconciliation.finding.raise");
  if (!isCriticalCategory(category)) throw new BusinessError("Choose a category from the list of critical categories.");
  const text = description.trim();
  if (!text) throw new BusinessError("Describe what was found.");
  let amountText: string | null = null;
  if (amount !== null && amount.trim() !== "") {
    try {
      const k = toKobo(amount);
      if (!(k > 0)) throw new BusinessError("An amount, if you give one, has to be above zero.");
      amountText = koboToString(k);
    } catch (e) {
      if (e instanceof MoneyError) throw new BusinessError(e.message);
      throw e;
    }
  }
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true } });
  if (!run) throw new BusinessError(NOT_FOUND);
  await db.$transaction(async (tx) => {
    const f = await tx.reconciliationFinding.create({ data: { organizationId: ctx.orgId, runId, category, description: text, amount: amountText, status: "OPEN", raisedBy: ctx.name, raisedByUserId: ctx.userId } });
    await logAudit(ctx, { action: "RECONCILIATION_FINDING_RAISED", entity: "PayrollRun", entityId: runId, newValue: { findingId: f.id, category, amount: amountText } }, tx);
  });
}

/** Resolves a finding: a written resolution, by someone with the waiver permission who did not raise it. */
export async function resolveFinding(ctx: Ctx, findingId: string, resolution: string) {
  assertCan(ctx, "reconciliation.waiver");
  const f = await db.reconciliationFinding.findFirst({ where: { id: findingId, organizationId: ctx.orgId } });
  if (!f) throw new BusinessError("Critical finding not found.");
  if (f.status !== "OPEN") throw new BusinessError("This finding has already been resolved.");
  if (f.raisedByUserId === ctx.userId) throw new BusinessError("You raised it, so someone else has to resolve it.");
  const text = resolution.trim();
  if (!text) throw new BusinessError("Write the resolution: what was checked and why the finding is closed.");
  await db.$transaction(async (tx) => {
    const done = await tx.reconciliationFinding.updateMany({ where: { id: f.id, organizationId: ctx.orgId, status: "OPEN" }, data: { status: "RESOLVED", resolvedBy: ctx.name, resolvedByUserId: ctx.userId, resolvedAt: new Date(), resolution: text } });
    if (done.count !== 1) throw new BusinessError("This finding has already been resolved.");
    await logAudit(ctx, { action: "RECONCILIATION_FINDING_RESOLVED", entity: "PayrollRun", entityId: f.runId, newValue: { findingId: f.id, category: f.category }, reason: text }, tx);
  });
}
