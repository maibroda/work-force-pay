import type { Ctx } from "@/lib/auth/context";
import type { ErrorEntry } from "@/lib/error-log";
import { logger } from "@/lib/logger";
import { assertCan, db } from "./_base";

/**
 * The error log (docs/plans/error-log.md). recordError is called by act() AFTER the result of a failed action is decided; it writes one counted row per person, per wording, per UTC day, holds no free
 * text, and can never throw, so it can never change what the action returns. listErrorLog is for audit.view, scoped to the caller's company. Nothing here edits or deletes a row.
 */
const utcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export async function recordError(ctx: Ctx, entry: ErrorEntry): Promise<void> {
  const write = () => {
    const now = new Date();
    const day = utcDay(now);
    return db.errorLog.upsert({
      where: { organizationId_userId_day_fingerprint: { organizationId: ctx.orgId, userId: ctx.userId, day, fingerprint: entry.fingerprint } },
      create: { organizationId: ctx.orgId, userId: ctx.userId, day, kind: entry.kind, code: entry.code, title: entry.title, source: entry.source, permission: entry.permission, fingerprint: entry.fingerprint, detail: entry.detail, firstSeenAt: now, lastSeenAt: now },
      update: { count: { increment: 1 }, lastSeenAt: now },
    });
  };
  try {
    try {
      await write();
    } catch {
      await write(); // two failures at the same instant can both try to create the row; the second then finds it
    }
  } catch (e) {
    logger.warn("error_log_not_recorded", { error: e });
  }
}

export interface ErrorLogRow {
  id: string;
  day: Date;
  kind: string;
  code: string;
  title: string;
  source: string | null;
  permission: string | null;
  detail: string | null;
  count: number;
  userId: string;
  userName: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export async function listErrorLog(ctx: Ctx, opts: { days?: number } = {}): Promise<{ rows: ErrorLogRow[]; totalFailures: number; days: number }> {
  assertCan(ctx, "audit.view");
  const days = Math.min(Math.max(Math.floor(opts.days ?? 30), 1), 3650);
  const since = new Date(Date.now() - days * 86400000);
  const found = await db.errorLog.findMany({ where: { organizationId: ctx.orgId, lastSeenAt: { gte: since } }, orderBy: [{ lastSeenAt: "desc" }], take: 2000 });
  const users = await db.user.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(found.map((r) => r.userId))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  const rows = found.map((r) => ({
    id: r.id,
    day: r.day,
    kind: r.kind,
    code: r.code,
    title: r.title,
    source: r.source,
    permission: r.permission,
    detail: r.detail,
    count: r.count,
    userId: r.userId,
    userName: name.get(r.userId) ?? "Unknown user",
    firstSeenAt: r.firstSeenAt,
    lastSeenAt: r.lastSeenAt,
  }));
  return { rows, totalFailures: rows.reduce((n, r) => n + r.count, 0), days };
}
