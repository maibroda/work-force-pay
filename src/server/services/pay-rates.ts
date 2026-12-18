import type { Ctx } from "@/lib/auth/context";
import { d, newestStartFirst } from "@/lib/dates";
import { BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

/**
 * A person's personal pay rate in force on a day (the last day of a rate counts), or null. If two start the same day, the one entered last applies, then the higher id: the same rule the pay run uses
 * (rates.ts, #405). Used by the loan pay and the final settlement, which used to read it by start date alone (docs/plans/version-tables-ties.md, the founder's answers 1 and 2).
 */
export async function personalPayRateOn(orgId: string, employeeId: string, date: Date, client: Tx = db) {
  return client.employeePayRate.findFirst({
    where: { organizationId: orgId, employeeId, effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] },
    orderBy: newestStartFirst(),
  });
}

/**
 * Makes the pay rate: closes the previous open one the day before, writes the new one and audits it. Used by createPayRate and when a proposed gross is approved
 * (src/server/services/pay-rate-proposals.ts), which passes the approver's own name as `approvedBy`. The caller has already checked who may do this.
 */
export async function applyPayRate(ctx: Ctx, tx: Tx, v: { employeeId: string; monthlyGross: number | string; structureCode?: string | null; reason: string; approvedBy: string; effectiveFrom: string; effectiveTo?: string | null }) {
  const from = d(v.effectiveFrom);
  const open = await tx.employeePayRate.findMany({
    where: { employeeId: v.employeeId, organizationId: ctx.orgId, effectiveTo: null },
  });
  for (const r of open) {
    if (r.effectiveFrom >= from)
      throw new BusinessError("A pay rate already starts on or after this date.");
    await tx.employeePayRate.update({
      where: { id: r.id },
      data: { effectiveTo: new Date(from.getTime() - 86400000) },
    });
  }
  const rate = await tx.employeePayRate.create({
    data: {
      organizationId: ctx.orgId,
      employeeId: v.employeeId,
      monthlyGross: v.monthlyGross,
      structureCode: v.structureCode || null,
      reason: v.reason,
      approvedBy: v.approvedBy,
      effectiveFrom: from,
      effectiveTo: v.effectiveTo ? d(v.effectiveTo) : null,
    },
  });
  await logAudit(
    ctx,
    {
      action: "EMPLOYEE_PAY_RATE_CHANGE",
      entity: "Employee",
      entityId: v.employeeId,
      newValue: rate,
      reason: v.reason,
    },
    tx,
  );
  return rate;
}
