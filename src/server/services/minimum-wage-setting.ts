import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { holdsMinimumWageApproverGrant } from "./minimum-wage-approver";

/**
 * Whether the statutory minimum wage applies to a company, and the second-person flow that changes it (bulk onboarding 3b, slice 1b-D1; docs/plans/minimum-wage-1b-d-screens.md; the founder's answers of
 * 2026-12-13 and 2026-12-14). Switching the requirement OFF is asked for by anyone with the settings right, with a reason, and applied only when a DIFFERENT person who holds the right to approve decides: by default
 * only the Company Administrator by role (never the platform administrator), or a named approver the owner of the company's register has granted (minimum-wage-approver.ts). Switching it back ON is direct, with a reason, and is kept as a record. Every attempt is kept, declined ones too. The audit log holds ids and the
 * new value, never the typed reasons (they are on the record). Nothing reads the setting yet: the payroll gate asks for the minimum wage only from slice 1b-C, so none of this changes any payroll result.
 * Every query is scoped to the company in context.
 */
const MIN_REASON = 20;
const reasonProblem = (reason: string | null | undefined, what: string): string | null =>
  (reason ?? "").trim().length < MIN_REASON ? `Give a reason for ${what} (at least ${MIN_REASON} characters).` : null;
const lockKey = (orgId: string) => `minimum-wage-setting:${orgId}`;

/** Asks for the requirement to be switched OFF for the company in context. Nothing changes until a second person approves. */
export async function requestMinimumWageOff(ctx: Ctx, reason: string) {
  assertCan(ctx, "settings.manage");
  const problem = reasonProblem(reason, "switching the minimum wage requirement off");
  if (problem) throw new BusinessError(problem);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(ctx.orgId)}))`;
    const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { minimumWageApplies: true } });
    if (!org) throw new BusinessError("Company not found.");
    if (!org.minimumWageApplies) throw new BusinessError("The minimum wage requirement is already switched off for this company.");
    if (await tx.minimumWageSettingChange.findFirst({ where: { organizationId: ctx.orgId, status: "REQUESTED" }, select: { id: true } }))
      throw new BusinessError("A request to switch the minimum wage requirement off is already waiting for approval.");
    const row = await tx.minimumWageSettingChange.create({
      data: { organizationId: ctx.orgId, requestedApplies: false, reason: reason.trim(), requestedBy: ctx.name, requestedByUserId: ctx.userId },
    });
    await logAudit(ctx, { action: "MINIMUM_WAGE_SETTING_REQUESTED", entity: "MinimumWageSettingChange", entityId: row.id, newValue: { requestedApplies: false } }, tx);
    return row;
  });
}

/** A DIFFERENT person who holds the right to approve decides a waiting request. Approving is the only thing that changes the setting, in the same transaction as the record. */
export async function decideMinimumWageChange(ctx: Ctx, id: string, decision: "APPROVE" | "DECLINE", reason: string) {
  // the role right, OR a grant that counts today (named by the owner of the company's register: minimum-wage-approver.ts); anyone else is refused
  if (!can(ctx.role, "minimumwage.setting.approve") && !(await holdsMinimumWageApproverGrant(ctx))) assertCan(ctx, "minimumwage.setting.approve");
  const req = await db.minimumWageSettingChange.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!req) throw new BusinessError("That request was not found.");
  if (req.status !== "REQUESTED") throw new BusinessError(`That request is already ${req.status.toLowerCase()}.`);
  if (req.requestedByUserId === ctx.userId) throw new BusinessError("You asked for this change, so someone else has to approve or decline it.");
  const problem = reasonProblem(reason, decision === "APPROVE" ? "approving this change" : "declining this change");
  if (problem) throw new BusinessError(problem);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(ctx.orgId)}))`;
    const claimed = await tx.minimumWageSettingChange.updateMany({
      where: { id, organizationId: ctx.orgId, status: "REQUESTED" },
      data: { status: decision === "APPROVE" ? "APPLIED" : "DECLINED", decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: new Date(), decisionReason: reason.trim() },
    });
    if (claimed.count !== 1) throw new BusinessError("That request has already been decided.");
    if (decision === "APPROVE") await tx.organization.update({ where: { id: ctx.orgId }, data: { minimumWageApplies: req.requestedApplies } });
    await logAudit(
      ctx,
      {
        action: decision === "APPROVE" ? "MINIMUM_WAGE_SETTING_APPROVED" : "MINIMUM_WAGE_SETTING_DECLINED",
        entity: "MinimumWageSettingChange",
        entityId: id,
        oldValue: { applies: true },
        newValue: { applies: decision === "APPROVE" ? req.requestedApplies : true, requestedByUserId: req.requestedByUserId },
      },
      tx,
    );
    return tx.minimumWageSettingChange.findUniqueOrThrow({ where: { id } });
  });
}

/** Switches the requirement back ON: direct, with a reason, no second person (it only restores the safe default). The change is kept as an APPLIED record. */
export async function switchMinimumWageOn(ctx: Ctx, reason: string) {
  assertCan(ctx, "settings.manage");
  const problem = reasonProblem(reason, "switching the minimum wage requirement back on");
  if (problem) throw new BusinessError(problem);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(ctx.orgId)}))`;
    const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { minimumWageApplies: true } });
    if (!org) throw new BusinessError("Company not found.");
    if (org.minimumWageApplies) throw new BusinessError("The minimum wage requirement is already on for this company.");
    const now = new Date();
    const row = await tx.minimumWageSettingChange.create({
      data: { organizationId: ctx.orgId, requestedApplies: true, status: "APPLIED", reason: reason.trim(), requestedBy: ctx.name, requestedByUserId: ctx.userId, decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: now, decisionReason: reason.trim() },
    });
    await tx.organization.update({ where: { id: ctx.orgId }, data: { minimumWageApplies: true } });
    await logAudit(ctx, { action: "MINIMUM_WAGE_SETTING_SWITCHED_ON", entity: "MinimumWageSettingChange", entityId: row.id, oldValue: { applies: false }, newValue: { applies: true } }, tx);
    return row;
  });
}

/** What the setting is, what waits, who may act, and the history newest first, for the company in context only. */
export async function minimumWageSettingOverview(ctx: Ctx) {
  assertCan(ctx, "payroll.view");
  const [org, pending, history, namedApprover] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { minimumWageApplies: true } }),
    db.minimumWageSettingChange.findFirst({ where: { organizationId: ctx.orgId, status: "REQUESTED" } }),
    db.minimumWageSettingChange.findMany({ where: { organizationId: ctx.orgId, status: { not: "REQUESTED" } }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 50 }),
    holdsMinimumWageApproverGrant(ctx),
  ]);
  return { applies: org.minimumWageApplies, pending, history, canRequest: can(ctx.role, "settings.manage"), canApprove: can(ctx.role, "minimumwage.setting.approve") || namedApprover };
}
