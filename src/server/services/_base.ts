import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { ForbiddenError, type Permission } from "@/lib/auth/permissions";
import { canCtx } from "@/lib/hr-functions";
import type { Problem } from "@/lib/problem";

export type Tx = Prisma.TransactionClient | PrismaClient;
export { db };

/** A refusal for a reason a person can act on. The message is what has always been shown; the optional problem adds a title, cause, next step and a fix link (src/lib/problem.ts). */
export class BusinessError extends Error {
  readonly problem?: Problem;
  constructor(message: string, problem?: Problem) {
    super(message);
    this.name = "BusinessError";
    this.problem = problem;
  }
}

/** Defence in depth: services re-check permissions even when the caller already did. */
export function assertCan(ctx: Ctx, permission: Permission) {
  if (!canCtx(ctx, permission)) throw new ForbiddenError(permission);
}

/** Every org-owned query goes through this to force tenancy scoping. */
export function org(ctx: Ctx) {
  return { organizationId: ctx.orgId };
}

export function toJson<T>(v: T): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue;
}
