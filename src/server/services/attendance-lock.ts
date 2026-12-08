import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { watDate } from "@/lib/payroll/hourly";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

/**
 * The attendance-period lock (D7, slice 2). An approver who did not record or correct a client's days for a FINISHED month locks that client's attendance for the month. While the
 * lock is live, that client's days in that month cannot be added, corrected, approved, withdrawn or taken by approved leave (the guard below is called by every write to the work
 * register that can change what a client is billed). Nothing here changes pay, hours or any invoice: slice 3 reads the lock to decide when a contract invoiced on attendance may be
 * invoiced. Behind a per-company switch that is OFF until an administrator turns it on; locks already made stay in force when it is switched off. A lock is never deleted or
 * rewritten: it is released once, with a reason, and the month can be locked again (a new row). Audit entries carry ids, the month and counts, never names of people.
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_REASON = 500;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const monthOf = (date: Date) => iso(date).slice(0, 7);
const firstDay = (month: string) => d(`${month}-01`);
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));

function checkMonth(month: string) {
  if (!MONTH.test(month ?? "")) throw new BusinessError("Choose a month as year and month, for example 2026-10.");
  return month;
}
const hasEnded = (month: string) => iso(lastDay(month)) < watDate(new Date());

type LockRow = Prisma.AttendancePeriodLockGetPayload<object>;
const shape = (l: LockRow, clientName?: string) => ({
  id: l.id,
  clientId: l.clientId,
  clientName: clientName ?? null,
  month: monthOf(l.month),
  lockedAt: l.lockedAt,
  lockedBy: l.lockedBy,
  lockedByUserId: l.lockedByUserId,
  dayCount: l.dayCount,
  releasedAt: l.releasedAt,
  releasedBy: l.releasedBy,
  releasedByUserId: l.releasedByUserId,
  releaseReason: l.releaseReason,
  live: l.releasedAt === null,
});
export type AttendanceLock = ReturnType<typeof shape>;

async function switchedOn(ctx: Ctx, tx: Tx = db) {
  const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { attendanceLockEnabled: true } });
  return Boolean(org?.attendanceLockEnabled);
}

export async function getAttendanceLockSetting(ctx: Ctx) {
  assertCan(ctx, "operations.view");
  return { enabled: await switchedOn(ctx) };
}

/** Switches the lock on or off for the company (administrators with the settings right). Locks already made stay in force either way. */
export async function setAttendanceLockEnabled(ctx: Ctx, enabled: boolean) {
  assertCan(ctx, "settings.manage");
  return db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: ctx.orgId }, data: { attendanceLockEnabled: enabled } });
    await logAudit(ctx, { action: "ATTENDANCE_LOCK_SWITCHED", entity: "Organization", entityId: ctx.orgId, newValue: { enabled, fields: ["attendanceLockEnabled"] } }, tx);
    return { enabled };
  });
}

/**
 * The guard every attendance write calls. Loads the company's live locks once (a few rows: clients times months) and returns a check for a client's day. Always enforced, whether or
 * not the switch is on: a lock that exists stays in force. `clientIds` is every client the day touches (the new one and, for a correction, the one it is moving away from).
 */
export async function attendanceGuard(tx: Tx, orgId: string) {
  const live = await tx.attendancePeriodLock.findMany({ where: { organizationId: orgId, releasedAt: null }, select: { clientId: true, month: true, client: { select: { name: true } } } });
  const held = new Map(live.map((l) => [`${l.clientId}|${monthOf(l.month)}`, l.client.name]));
  return (clientIds: (string | null | undefined)[], date: Date) => {
    if (!held.size) return;
    const month = monthOf(date);
    for (const id of new Set(clientIds)) {
      const name = id ? held.get(`${id}|${month}`) : undefined;
      if (name !== undefined)
        throw new BusinessError(`Attendance for ${name} in ${monthLabel(month)} is locked, so ${iso(date)} cannot be changed. Someone who can approve attendance has to unlock the month, with a reason, first. Nothing was changed.`);
    }
  };
}

/** One check, for callers with a single day. */
export async function assertAttendanceEditable(tx: Tx, orgId: string, clientIds: (string | null | undefined)[], date: Date) {
  (await attendanceGuard(tx, orgId))(clientIds, date);
}

/** Locks a client's attendance for a finished month. Needs the right to approve attendance; not the person who recorded or last corrected any of those days; nothing may still be waiting for approval. */
export async function lockAttendancePeriod(ctx: Ctx, v: { clientId: string; month: string }) {
  assertCan(ctx, "attendance.approve");
  const month = checkMonth(v.month);
  return db.$transaction(
    async (tx) => {
      if (!(await switchedOn(ctx, tx))) throw new BusinessError("The attendance lock is not switched on for your company. An administrator can switch it on.");
      const client = await tx.client.findFirst({ where: { id: v.clientId, organizationId: ctx.orgId }, select: { id: true, name: true } });
      if (!client) throw new BusinessError("Client not found.");
      if (!hasEnded(month)) throw new BusinessError(`${monthLabel(month)} has not finished yet, so it cannot be locked.`);
      const already = await tx.attendancePeriodLock.findFirst({ where: { organizationId: ctx.orgId, clientId: client.id, month: firstDay(month), releasedAt: null } });
      if (already) throw new BusinessError(`${client.name} is already locked for ${monthLabel(month)}.`);
      const rows = await tx.workRegister.findMany({
        where: { organizationId: ctx.orgId, clientId: client.id, date: { gte: firstDay(month), lte: lastDay(month) } },
        select: { approvalStatus: true, recordedBy: true, recordedByUserId: true },
      });
      if (!rows.length) throw new BusinessError(`Nothing recorded for ${client.name} in ${monthLabel(month)}, so there is nothing to lock.`);
      const waiting = rows.filter((r) => r.approvalStatus === "WAITING").length;
      if (waiting) throw new BusinessError(`${waiting} ${plural(waiting, "day is", "days are")} still waiting for approval for ${client.name} in ${monthLabel(month)}. Approve ${plural(waiting, "it", "them")} first.`);
      const own = rows.filter((r) => (r.recordedByUserId ? r.recordedByUserId === ctx.userId : r.recordedBy === ctx.name)).length;
      if (own) throw new BusinessError(`You recorded or corrected ${own} of these days, so someone else has to lock the month. Nothing was locked.`);
      let lock: LockRow;
      try {
        lock = await tx.attendancePeriodLock.create({ data: { organizationId: ctx.orgId, clientId: client.id, month: firstDay(month), lockedBy: ctx.name, lockedByUserId: ctx.userId, dayCount: rows.length } });
      } catch (e) {
        if ((e as { code?: string }).code === "P2002") throw new BusinessError(`${client.name} is already locked for ${monthLabel(month)}.`);
        throw e;
      }
      await logAudit(ctx, { action: "ATTENDANCE_PERIOD_LOCKED", entity: "AttendancePeriodLock", entityId: lock.id, newValue: { clientId: client.id, month, days: rows.length } }, tx);
      return shape(lock, client.name);
    },
    { timeout: 60_000 },
  );
}

/** Releases a live lock, with a reason. The lock stays in the history; the month can be locked again. */
export async function unlockAttendancePeriod(ctx: Ctx, lockId: string, reason: string) {
  assertCan(ctx, "attendance.approve");
  const why = (reason ?? "").trim();
  if (why.length < 3) throw new BusinessError("Give a reason for unlocking the month.");
  if (why.length > MAX_REASON) throw new BusinessError(`The reason can be at most ${MAX_REASON} characters.`);
  return db.$transaction(async (tx) => {
    const lock = await tx.attendancePeriodLock.findFirst({ where: { id: lockId, organizationId: ctx.orgId } });
    if (!lock) throw new BusinessError("Lock not found.");
    if (lock.releasedAt) throw new BusinessError("This lock has already been released.");
    const done = await tx.attendancePeriodLock.updateMany({
      where: { id: lock.id, organizationId: ctx.orgId, releasedAt: null },
      data: { releasedAt: new Date(), releasedBy: ctx.name, releasedByUserId: ctx.userId, releaseReason: why },
    });
    if (done.count !== 1) throw new BusinessError("This lock has already been released.");
    await logAudit(ctx, { action: "ATTENDANCE_PERIOD_UNLOCKED", entity: "AttendancePeriodLock", entityId: lock.id, reason: why, newValue: { clientId: lock.clientId, month: monthOf(lock.month) } }, tx);
    return shape((await tx.attendancePeriodLock.findUniqueOrThrow({ where: { id: lock.id } })));
  });
}

/** Locks made for the company, newest first, released ones included. */
export async function listAttendanceLocks(ctx: Ctx, f: { month?: string; clientId?: string } = {}) {
  assertCan(ctx, "operations.view");
  const where: Prisma.AttendancePeriodLockWhereInput = { organizationId: ctx.orgId };
  if (f.month) where.month = firstDay(checkMonth(f.month));
  if (f.clientId) where.clientId = f.clientId;
  const rows = await db.attendancePeriodLock.findMany({ where, orderBy: { lockedAt: "desc" }, take: 500, include: { client: { select: { name: true } } } });
  return rows.map((r) => shape(r, r.client.name));
}

/** For each client with attendance in the month: days recorded, days still waiting for approval, and the live lock if there is one. */
export async function attendanceLockOverview(ctx: Ctx, month: string) {
  assertCan(ctx, "operations.view");
  checkMonth(month);
  const range = { gte: firstDay(month), lte: lastDay(month) };
  const [days, waiting, locks] = await Promise.all([
    db.workRegister.groupBy({ by: ["clientId"], where: { organizationId: ctx.orgId, date: range }, _count: { _all: true } }),
    db.workRegister.groupBy({ by: ["clientId"], where: { organizationId: ctx.orgId, date: range, approvalStatus: "WAITING" }, _count: { _all: true } }),
    db.attendancePeriodLock.findMany({ where: { organizationId: ctx.orgId, month: firstDay(month), releasedAt: null } }),
  ]);
  const ids = [...new Set([...days.map((x) => x.clientId), ...locks.map((l) => l.clientId)])];
  const clients = await db.client.findMany({ where: { organizationId: ctx.orgId, id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const ended = hasEnded(month);
  return {
    month,
    ended,
    clients: clients.map((c) => {
      const l = locks.find((x) => x.clientId === c.id);
      return {
        clientId: c.id,
        clientName: c.name,
        days: days.find((x) => x.clientId === c.id)?._count._all ?? 0,
        waiting: waiting.find((x) => x.clientId === c.id)?._count._all ?? 0,
        ended,
        lock: l ? shape(l, c.name) : null,
      };
    }),
  };
}
