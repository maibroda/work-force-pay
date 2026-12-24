import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { maskAuditValues } from "@/lib/audit-mask";
import { SECURITY_ACTIONS } from "@/lib/auth/login-guard";
import { db, toJson, type Tx } from "./_base";

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
}

export async function logAudit(ctx: Ctx, entry: AuditEntry, tx: Tx = db) {
  // The log is append-only, so personal details are taken out HERE, before the row exists, whatever the caller passed (src/lib/audit-mask.ts).
  const safe = maskAuditValues(
    entry.oldValue === undefined ? undefined : toJson(entry.oldValue),
    entry.newValue === undefined ? undefined : toJson(entry.newValue),
  );
  await tx.auditLog.create({
    data: {
      organizationId: ctx.orgId,
      userId: ctx.userId,
      userName: ctx.name,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      oldValue: safe.oldValue as Prisma.InputJsonValue | undefined,
      newValue: safe.newValue as Prisma.InputJsonValue | undefined,
      reason: entry.reason ?? null,
      // `bureau` is set when bureau staff did this while working in a client organization: the organization they work for
      metadata: toJson({ role: ctx.role, ip: ctx.ip ?? null, ...(ctx.homeOrgId ? { bureau: ctx.homeOrgId } : {}) }),
    },
  });
}

export async function listAudit(
  ctx: Ctx,
  filter: { entity?: string; action?: string; q?: string; security?: boolean; take?: number } = {},
) {
  return db.auditLog.findMany({
    where: {
      organizationId: ctx.orgId,
      ...(filter.security ? { action: { in: [...SECURITY_ACTIONS] } } : {}),
      ...(filter.entity ? { entity: filter.entity } : {}),
      ...(filter.action ? { action: { contains: filter.action, mode: "insensitive" } } : {}),
      ...(filter.q
        ? {
            OR: [
              { userName: { contains: filter.q, mode: "insensitive" } },
              { entityId: { contains: filter.q } },
              { reason: { contains: filter.q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: filter.take ?? 300,
  });
}
