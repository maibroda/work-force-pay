import type { Ctx } from "@/lib/auth/context";
import { newestFirst, QUEUES, type InboxEntry } from "@/lib/waiting";
import { db } from "./_base";
import { readQueues, SCAN } from "./waiting-on-me";

/**
 * NOTIFICATION HISTORY (docs/plans/admin-approvals-steps-2-5.md, step 2). Each time the bell counts what is waiting on a person, this keeps one row for each item: when it was first seen,
 * when they marked it read and when it stopped waiting for them. It decides nothing and is not an approval record (the audit log is). A row holds the queue, the record and the link: never a
 * name, an amount or typed text. Nothing is deleted. A support session writes nothing.
 */
const keyOf = (queue: string, recordId: string) => `${queue}:${recordId}`;

async function sync(ctx: Ctx) {
  const all = await readQueues(ctx, SCAN);
  if (ctx.supportGrant) return { total: 0, entries: [] as InboxEntry[], unread: new Set<string>() };
  const entries = all.flatMap(({ q, found }) => found.entries.map((e): InboxEntry => ({ ...e, queue: q.key, title: q.title, area: q.area })));
  // a queue too long to read whole is not judged: an item missing from the part read may still be waiting
  const partly = new Set<string>(all.filter(({ found }) => found.count > SCAN).map(({ q }) => q.key));
  const mine = { organizationId: ctx.orgId, userId: ctx.userId, leftAt: null };
  const open = await db.approvalNotification.findMany({ where: mine, select: { id: true, queue: true, recordId: true, readAt: true } });

  const known = new Set(open.map((o) => keyOf(o.queue, o.recordId)));
  const added = entries.filter((e) => !known.has(keyOf(e.queue, e.id)));
  if (added.length)
    await db.approvalNotification.createMany({ data: added.map((e) => ({ organizationId: ctx.orgId, userId: ctx.userId, queue: e.queue, recordId: e.id, href: e.href })), skipDuplicates: true });

  const now = new Set(entries.map((e) => keyOf(e.queue, e.id)));
  const gone = open.filter((o) => !now.has(keyOf(o.queue, o.recordId)) && !partly.has(o.queue));
  if (gone.length) await db.approvalNotification.updateMany({ where: { ...mine, id: { in: gone.map((g) => g.id) } }, data: { leftAt: new Date() } });

  const read = new Set(open.filter((o) => o.readAt).map((o) => keyOf(o.queue, o.recordId)));
  return { total: all.reduce((sum, r) => sum + r.found.count, 0), entries, unread: new Set([...now].filter((k) => !read.has(k))) };
}

/** The bell's numbers: how many wait, and how many of those the person has not marked read. */
export async function notificationCounts(ctx: Ctx): Promise<{ total: number; unread: number }> {
  const s = await sync(ctx);
  return { total: s.total, unread: s.unread.size };
}

export type ListedEntry = InboxEntry & { unread: boolean };
export interface EarlierEntry {
  id: string;
  title: string;
  area: string;
  href: string;
  firstSeenAt: Date;
  leftAt: Date;
}

/** What is waiting now (newest first, up to `take` from each queue and `limit` in all) and what has waited before. */
export async function notificationList(ctx: Ctx, take = 20, limit = 100): Promise<{ total: number; unread: number; entries: ListedEntry[]; earlier: EarlierEntry[] }> {
  const s = await sync(ctx);
  const perQueue = new Map<string, number>();
  const entries = [...s.entries]
    .sort(newestFirst)
    .filter((e) => {
      const n = (perQueue.get(e.queue) ?? 0) + 1;
      perQueue.set(e.queue, n);
      return n <= take;
    })
    .slice(0, limit)
    .map((e) => ({ ...e, unread: s.unread.has(keyOf(e.queue, e.id)) }));
  return { total: s.total, unread: s.unread.size, entries, earlier: ctx.supportGrant ? [] : await earlierNotifications(ctx) };
}

export async function earlierNotifications(ctx: Ctx, take = 100): Promise<EarlierEntry[]> {
  const rows = await db.approvalNotification.findMany({ where: { organizationId: ctx.orgId, userId: ctx.userId, leftAt: { not: null } }, orderBy: [{ leftAt: "desc" }, { id: "asc" }], take });
  return rows.map((r) => {
    const q = QUEUES.find((x) => x.key === r.queue);
    return { id: r.id, title: q?.title ?? "Approval", area: q?.area ?? "", href: r.href, firstSeenAt: r.firstSeenAt, leftAt: r.leftAt! };
  });
}

/** Marks everything the person currently has as read. Theirs only. */
export async function markNotificationsRead(ctx: Ctx): Promise<void> {
  if (ctx.supportGrant) return;
  await db.approvalNotification.updateMany({ where: { organizationId: ctx.orgId, userId: ctx.userId, readAt: null }, data: { readAt: new Date() } });
}
