/**
 * The Tenant Owner (payroll governance step 3a, docs/plans/payroll-governance-plan.md).
 *
 * A designation, not a role: ONE named, active Company Administrator per company, who is the person that may later request the sole-operator exception. Being the owner grants NO
 * payroll right of any kind (no review, no approval, no release of payment), and an owner who prepared a payroll is bound by the same separation of duties as anyone else.
 *
 * Designating, transferring and revoking need explicit confirmation and are audited. The history is kept (rows are only ended, never deleted or rewritten: a database trigger
 * refuses it), and the database allows only one current owner per company. If the owner is switched off, loses Company Administrator access or their access date passes, the
 * company is flagged NEEDS_REASSIGNING, worked out live every time, and another Company Administrator may designate a new owner.
 */
import type { Ctx } from "@/lib/auth/context";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { revokeActiveExceptions } from "./approval-exception-store";

export type OwnerStatus = "NONE" | "OK" | "NEEDS_REASSIGNING";

const utcToday = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const stillHasAccess = (u: { active: boolean; role: string; accessEndsOn: Date | null }, now: Date) =>
  u.active && u.role === "COMPANY_ADMIN" && (u.accessEndsOn === null || u.accessEndsOn >= utcToday(now));

/** Who the company's owner is, and whether they can still act as one. */
export async function currentOwner(orgId: string, client: Tx | typeof db = db, now: Date = new Date()) {
  const owner = await client.tenantOwnerDesignation.findFirst({
    where: { organizationId: orgId, current: true },
    include: { user: { select: { id: true, name: true, email: true, role: true, active: true, accessEndsOn: true } } },
  });
  if (!owner) return { status: "NONE" as OwnerStatus, owner: null };
  return { status: (stillHasAccess(owner.user, now) ? "OK" : "NEEDS_REASSIGNING") as OwnerStatus, owner };
}

/** The user, if they are an active Company Administrator of THIS company. */
async function eligibleAdmin(orgId: string, userId: string, client: Tx | typeof db = db) {
  const u = await client.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { id: true, name: true, email: true, role: true, active: true, accessEndsOn: true } });
  if (!u || !stillHasAccess(u, new Date())) throw new BusinessError("The Tenant Owner must be an active Company Administrator of this company.");
  return u;
}

const needReason = (reason: string, what: string) => {
  const r = reason.trim();
  if (!r) throw new BusinessError(`Give the reason for ${what}.`);
  return r;
};

/** Names the company's first owner, or a new one when the previous owner has lost access. */
export async function designateOwner(ctx: Ctx, userId: string, confirmed: boolean) {
  assertCan(ctx, "tenant.owner.manage");
  if (!confirmed) throw new BusinessError("Confirm that you are designating this person as the company's Tenant Owner.");
  const cur = await currentOwner(ctx.orgId);
  if (cur.status === "OK") throw new BusinessError("This company already has an owner. The owner hands ownership over with a transfer.");
  const designee = await eligibleAdmin(ctx.orgId, userId);
  await db.$transaction(async (tx) => {
    if (cur.owner) {
      await tx.tenantOwnerDesignation.update({
        where: { id: cur.owner.id },
        data: { current: null, endedAt: new Date(), endedBy: ctx.name, endedByUserId: ctx.userId, endKind: "REASSIGNED", endReason: "The owner no longer held active Company Administrator access." },
      });
      await revokeActiveExceptions(ctx, "The Tenant Owner changed, so exceptions asked for by the previous owner no longer apply.", { tx });
    }
    await tx.tenantOwnerDesignation.create({
      data: {
        organizationId: ctx.orgId,
        userId: designee.id,
        current: true,
        designatedBy: ctx.name,
        designatedByUserId: ctx.userId,
        confirmation: `${ctx.name} confirmed that ${designee.name} is the company's Tenant Owner.`,
      },
    });
    await logAudit(
      ctx,
      { action: "TENANT_OWNER_DESIGNATED", entity: "Organization", entityId: ctx.orgId, oldValue: cur.owner ? { ownerUserId: cur.owner.userId } : undefined, newValue: { ownerUserId: designee.id, ownerName: designee.name } },
      tx,
    );
  });
}

/** The owner hands ownership to another active Company Administrator. Only the owner may (or the platform administrator, in writing, if the owner cannot). */
export async function transferOwnership(ctx: Ctx, toUserId: string, confirmed: boolean, reason: string) {
  assertCan(ctx, "tenant.owner.manage");
  if (!confirmed) throw new BusinessError("Confirm that you are handing over the company's ownership.");
  const why = needReason(reason, "handing over ownership");
  const cur = await currentOwner(ctx.orgId);
  if (cur.status === "NONE") throw new BusinessError("This company has no owner yet: designate one.");
  if (cur.status === "NEEDS_REASSIGNING") throw new BusinessError("The owner no longer has access: designate a new owner instead.");
  const owner = cur.owner!;
  if (ctx.userId !== owner.userId && ctx.role !== "SUPER_ADMIN") throw new BusinessError("Only the current owner can hand ownership over.");
  if (toUserId === owner.userId) throw new BusinessError("That person is already the owner.");
  const next = await eligibleAdmin(ctx.orgId, toUserId);
  await db.$transaction(async (tx) => {
    await tx.tenantOwnerDesignation.update({ where: { id: owner.id }, data: { current: null, endedAt: new Date(), endedBy: ctx.name, endedByUserId: ctx.userId, endKind: "TRANSFERRED", endReason: why } });
    await revokeActiveExceptions(ctx, "The Tenant Owner changed, so exceptions asked for by the previous owner no longer apply.", { tx });
    await tx.tenantOwnerDesignation.create({
      data: {
        organizationId: ctx.orgId,
        userId: next.id,
        current: true,
        designatedBy: ctx.name,
        designatedByUserId: ctx.userId,
        confirmation: `${ctx.name} confirmed handing ownership from ${owner.user.name} to ${next.name}.`,
      },
    });
    await logAudit(ctx, { action: "TENANT_OWNER_TRANSFERRED", entity: "Organization", entityId: ctx.orgId, oldValue: { ownerUserId: owner.userId }, newValue: { ownerUserId: next.id, ownerName: next.name }, reason: why }, tx);
  });
}

/** Ends the company's ownership with nobody in its place. The owner or the platform administrator, with a reason. */
export async function revokeOwnership(ctx: Ctx, reason: string) {
  assertCan(ctx, "tenant.owner.manage");
  const why = needReason(reason, "ending the company's ownership");
  const cur = await currentOwner(ctx.orgId);
  if (!cur.owner) throw new BusinessError("This company has no owner to revoke.");
  if (ctx.userId !== cur.owner.userId && ctx.role !== "SUPER_ADMIN") throw new BusinessError("Only the current owner can end the company's ownership.");
  await db.$transaction(async (tx) => {
    await tx.tenantOwnerDesignation.update({ where: { id: cur.owner!.id }, data: { current: null, endedAt: new Date(), endedBy: ctx.name, endedByUserId: ctx.userId, endKind: "REVOKED", endReason: why } });
    await revokeActiveExceptions(ctx, "The company has no Tenant Owner now, so exceptions no longer apply.", { tx });
    await logAudit(ctx, { action: "TENANT_OWNER_REVOKED", entity: "Organization", entityId: ctx.orgId, oldValue: { ownerUserId: cur.owner!.userId }, reason: why }, tx);
  });
}

/** Every period of ownership the company has had, newest first (the record of who held it and how it was handed on). */
export async function ownershipHistory(orgId: string) {
  return db.tenantOwnerDesignation.findMany({ where: { organizationId: orgId }, include: { user: { select: { name: true, email: true } } }, orderBy: { designatedAt: "desc" } });
}
