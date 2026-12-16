import type { Ctx } from "@/lib/auth/context";
import { can, ForbiddenError } from "@/lib/auth/permissions";
import { addDays, d, iso } from "@/lib/dates";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { bureauOrgId } from "./bureau";

/**
 * Naming who may approve switching the statutory minimum wage requirement OFF for a company (slice 1 of docs/plans/minimum-wage-named-approver.md, option B, chosen by the founder on 2026-12-15).
 * Today only the Company Administrator role holds the right to approve, and there are no custom roles, so a company with one Company Administrator could never switch the requirement off. This lets the
 * OWNER of the company's register name a user OF THAT COMPANY as an approver:
 *  - the owner of a bureau client's register is its BUREAU (a manager of that bureau; the platform administrator cannot);
 *  - the owner of a stand-alone company's register is the PLATFORM ADMINISTRATOR;
 *  - the company itself never names its own approver, so one administrator cannot pick a friend to approve their own request.
 * The person must be an active, employee (not external) user of that company whose role can open the minimum wage page, and not already hold the right by role. A reason of at least 20 characters and an end date
 * (at most a year ahead) are required; a grant is revoked with a reason, never deleted. Deciding a request is otherwise unchanged: never the person who asked, a reason of 20 characters, an audit entry
 * (ids and dates only, never the typed reasons). Nothing in a payroll run reads any of this.
 */
const MIN_REASON = 20;
const MAX_DAYS_AHEAD = 365;
const today = () => iso(new Date());

const reasonProblem = (reason: string | null | undefined, what: string): string | null =>
  (reason ?? "").trim().length < MIN_REASON ? `Give a reason for ${what} (at least ${MIN_REASON} characters).` : null;
const lockKey = (orgId: string) => `minimum-wage-approver:${orgId}`;

/** Who owns this company's register, and so may name or revoke its approvers; refuses everyone else. */
async function requireOwner(ctx: Ctx, companyId: string) {
  const company = await db.organization.findUnique({ where: { id: companyId }, select: { id: true, bureauOrganizationId: true } });
  if (!company) throw new BusinessError("Company not found.");
  if (company.bureauOrganizationId) {
    assertCan(ctx, "bureau.manage");
    if (bureauOrgId(ctx) !== company.bureauOrganizationId) throw new BusinessError("Only the bureau that looks after this company may name or revoke its minimum wage approvers.");
    return { company, ownerOrgId: company.bureauOrganizationId };
  }
  if (ctx.role !== "SUPER_ADMIN") throw new BusinessError("Only the platform administrator may name or revoke a minimum wage approver for a company that has no bureau.");
  return { company, ownerOrgId: ctx.orgId };
}

/** Whether the caller owns this company's register (so the naming form may be shown): the same rule as requireOwner, as a yes or no. Anything unexpected still fails loudly. */
async function mayName(ctx: Ctx, companyId: string): Promise<boolean> {
  try {
    await requireOwner(ctx, companyId);
    return true;
  } catch (e) {
    if (e instanceof BusinessError || e instanceof ForbiddenError) return false;
    throw e;
  }
}

/** Who may be named: the same conditions grantMinimumWageApprover enforces, used to offer the right people (an active employee user whose role can open the page and does not hold the right already). */
const qualifies = (u: { role: Parameters<typeof can>[0]; active: boolean; external: boolean }) =>
  u.active && !u.external && !can(u.role, "minimumwage.setting.approve") && can(u.role, "payroll.view");

/** Names a user of the company as an approver. Refused unless the caller owns the company's register. */
export async function grantMinimumWageApprover(ctx: Ctx, input: { clientOrgId: string; userId: string; reason: string; endsOn: string }) {
  const { company, ownerOrgId } = await requireOwner(ctx, input.clientOrgId);
  const problem = reasonProblem(input.reason, "naming this approver");
  if (problem) throw new BusinessError(problem);
  const endsOn = (input.endsOn ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || iso(d(endsOn)) !== endsOn) throw new BusinessError("Give the last day this approval counts (an end date, as year-month-day).");
  if (endsOn < today()) throw new BusinessError("The end date cannot be in the past.");
  if (endsOn > iso(addDays(d(today()), MAX_DAYS_AHEAD))) throw new BusinessError("An approver can be named for at most a year: choose an end date within the next year.");
  const user = await db.user.findFirst({ where: { id: input.userId, organizationId: company.id } });
  if (!user) throw new BusinessError("That person is not a user of this company.");
  if (!user.active) throw new BusinessError("That person's account is not active.");
  if (user.external) throw new BusinessError("An external adviser's login cannot be named: choose an employee user of the company.");
  if (can(user.role, "minimumwage.setting.approve")) throw new BusinessError("That person already holds the right to approve through their role.");
  if (!can(user.role, "payroll.view")) throw new BusinessError("That person's role cannot open the minimum wage page, so they could not see what they would approve.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(company.id)}))`;
    const counting = await tx.minimumWageApproverGrant.findFirst({ where: { organizationId: company.id, userId: user.id, revokedAt: null, endsOn: { gte: d(today()) } }, select: { id: true } });
    if (counting) throw new BusinessError("That person is already named as an approver. Revoke it first if the end date has to change.");
    const row = await tx.minimumWageApproverGrant.create({
      data: { organizationId: company.id, userId: user.id, reason: input.reason.trim(), grantedByUserId: ctx.userId, grantedBy: ctx.name, grantedByOrganizationId: ownerOrgId, endsOn: d(endsOn) },
    });
    const entry = { action: "MINIMUM_WAGE_APPROVER_GRANTED", entity: "MinimumWageApproverGrant", entityId: row.id, newValue: { userId: user.id, endsOn } };
    await logAudit({ ...ctx, orgId: company.id }, entry, tx);
    await logAudit({ ...ctx, orgId: ownerOrgId }, entry, tx);
    return row;
  });
}

/** Ends a named approver's right now, with a reason. The row is kept. Refused unless the caller owns the company's register. */
export async function revokeMinimumWageApprover(ctx: Ctx, grantId: string, reason: string) {
  const grant = await db.minimumWageApproverGrant.findUnique({ where: { id: grantId } });
  if (!grant) throw new BusinessError("That approver was not found.");
  const { company, ownerOrgId } = await requireOwner(ctx, grant.organizationId);
  const problem = reasonProblem(reason, "revoking this approver");
  if (problem) throw new BusinessError(problem);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(company.id)}))`;
    const claimed = await tx.minimumWageApproverGrant.updateMany({
      where: { id: grantId, organizationId: company.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedByUserId: ctx.userId, revokedBy: ctx.name, revokeReason: reason.trim() },
    });
    if (claimed.count !== 1) throw new BusinessError("That approver is already revoked.");
    const entry = { action: "MINIMUM_WAGE_APPROVER_REVOKED", entity: "MinimumWageApproverGrant", entityId: grantId, oldValue: { userId: grant.userId, endsOn: iso(grant.endsOn) } };
    await logAudit({ ...ctx, orgId: company.id }, entry, tx);
    await logAudit({ ...ctx, orgId: ownerOrgId }, entry, tx);
    return tx.minimumWageApproverGrant.findUniqueOrThrow({ where: { id: grantId } });
  });
}

/** The named approvers of the company in context (and the revoked and ended ones), newest first. Needs the payroll view right; never shows another company's. */
export async function listMinimumWageApprovers(ctx: Ctx) {
  assertCan(ctx, "payroll.view");
  const rows = await db.minimumWageApproverGrant.findMany({
    where: { organizationId: ctx.orgId },
    include: { user: { select: { name: true, email: true, role: true } } },
    orderBy: [{ grantedAt: "desc" }, { id: "desc" }],
  });
  const now = today();
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    name: r.user.name,
    email: r.user.email,
    role: r.user.role,
    reason: r.reason,
    grantedBy: r.grantedBy,
    grantedAt: r.grantedAt,
    endsOn: r.endsOn,
    revokedAt: r.revokedAt,
    revokedBy: r.revokedBy,
    revokeReason: r.revokeReason,
    status: r.revokedAt ? ("REVOKED" as const) : iso(r.endsOn) < now ? ("ENDED" as const) : ("ACTIVE" as const),
  }));
}

/** What the company page shows: the named approvers of the company in context, and (only to the owner of its register) whether the naming form is shown and who may be offered in it. Needs the payroll view right. */
export async function minimumWageApproverOverview(ctx: Ctx) {
  assertCan(ctx, "payroll.view");
  const approvers = await listMinimumWageApprovers(ctx);
  const canName = await mayName(ctx, ctx.orgId);
  if (!canName) return { approvers, canName, candidates: [] as Array<{ id: string; name: string; email: string; role: string }> };
  const counting = new Set(approvers.filter((a) => a.status === "ACTIVE").map((a) => a.userId));
  const users = await db.user.findMany({ where: { organizationId: ctx.orgId, active: true, external: false }, select: { id: true, name: true, email: true, role: true, active: true, external: true }, orderBy: { name: "asc" } });
  const candidates = users.filter((u) => qualifies(u) && !counting.has(u.id)).map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role as string }));
  return { approvers, canName, candidates };
}

/** Whether the person in context holds a grant that counts today for the company in context: not revoked, not ended, and the person still an active employee user. */
export async function holdsMinimumWageApproverGrant(ctx: Ctx): Promise<boolean> {
  const grant = await db.minimumWageApproverGrant.findFirst({
    where: { organizationId: ctx.orgId, userId: ctx.userId, revokedAt: null, endsOn: { gte: d(today()) }, user: { active: true, external: false } },
    select: { id: true },
  });
  return Boolean(grant);
}
