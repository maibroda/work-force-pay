import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { assertPeriodEditable, FROZEN } from "./operations";
import { attendanceGuard } from "./attendance-lock";
import { approvalSettings, LEAVE_APPROVER, revisionsOf, snapshot, writeRevisions } from "./attendance-history";
import { fullName } from "@/lib/utils";

/**
 * Attendance approval (core workflow audit gap G1, the founder's decisions of 2026-12-04): a per-company switch, OFF by default. When it is on, a day of attendance is recorded as WAITING and
 * Operations approves it; a day that is waiting does not stop payroll being calculated but stops it being submitted or approved. Whoever recorded (or last corrected) a day can never approve it.
 */

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Turns the requirement on or off for the company. On: days from `from` (default today) onward that are already recorded and still open start waiting; earlier days are "not required". Audited. */
export async function setAttendanceApprovalRequired(ctx: Ctx, required: boolean, from?: string) {
  assertCan(ctx, "settings.manage");
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new BusinessError("The start date is not a valid date.");
  const startIso = from ?? iso(new Date());
  return db.$transaction(async (tx) => {
    const old = await approvalSettings(tx, ctx.orgId);
    let waiting = 0;
    let autoApproved = 0;
    if (required) {
      await tx.organization.update({ where: { id: ctx.orgId }, data: { attendanceApprovalRequired: true, attendanceApprovalFrom: d(startIso) } });
      // months whose payroll is already approved are never touched
      const frozen = await tx.payrollPeriod.findMany({ where: { organizationId: ctx.orgId, status: FROZEN }, select: { startDate: true, endDate: true } });
      // a client's month that is locked (D7 slice 2) is never touched either
      const locked = await tx.attendancePeriodLock.findMany({ where: { organizationId: ctx.orgId, releasedAt: null }, select: { clientId: true, month: true } });
      const spared: Prisma.WorkRegisterWhereInput[] = [
        ...frozen.map((p) => ({ date: { gte: p.startDate, lte: p.endDate } })),
        ...locked.map((l) => ({ clientId: l.clientId, date: { gte: l.month, lte: new Date(Date.UTC(l.month.getUTCFullYear(), l.month.getUTCMonth() + 1, 0)) } })),
      ];
      const open: Prisma.WorkRegisterWhereInput = {
        organizationId: ctx.orgId,
        approvalStatus: "NOT_REQUIRED",
        date: { gte: d(startIso) },
        ...(spared.length ? { NOT: { OR: spared } } : {}),
      };
      const leaveDays: Prisma.WorkRegisterWhereInput = { attendanceStatus: "LEAVE", source: "SYSTEM" };
      autoApproved = (await tx.workRegister.updateMany({ where: { ...open, ...leaveDays }, data: { approvalStatus: "APPROVED", approvedAt: new Date(), approvedBy: LEAVE_APPROVER } })).count;
      waiting = (await tx.workRegister.updateMany({ where: open, data: { approvalStatus: "WAITING" } })).count;
    } else {
      await tx.organization.update({ where: { id: ctx.orgId }, data: { attendanceApprovalRequired: false } }); // statuses stay as they are; they simply stop counting
    }
    await logAudit(
      ctx,
      {
        action: "ATTENDANCE_APPROVAL_SETTING",
        entity: "Organization",
        entityId: ctx.orgId,
        oldValue: { required: old.required, from: old.from },
        newValue: { required, from: required ? startIso : old.from, daysNowWaiting: waiting, leaveDaysApproved: autoApproved },
      },
      tx,
    );
    return { required, from: required ? startIso : old.from, waiting, autoApproved };
  });
}

/** Approves days that are waiting. All or nothing. Not the person who recorded (or last corrected) a day, not another company's days, not a month whose payroll is approved. */
export async function approveAttendance(ctx: Ctx, ids: string[]) {
  assertCan(ctx, "attendance.approve");
  const want = [...new Set(ids)];
  if (!want.length) throw new BusinessError("Choose at least one day to approve.");
  return db.$transaction(
    async (tx) => {
      const rows = await tx.workRegister.findMany({ where: { id: { in: want }, organizationId: ctx.orgId } });
      if (rows.length !== want.length) throw new BusinessError("Some of these days were not found.");
      const notWaiting = rows.filter((r) => r.approvalStatus !== "WAITING").length;
      if (notWaiting) throw new BusinessError(`${notWaiting} of these ${plural(notWaiting, "days is", "days are")} not waiting for approval, so nothing was approved.`);
      const guard = await attendanceGuard(tx, ctx.orgId);
      for (const r of rows) guard([r.clientId], r.date); // a locked client-month cannot change (D7 slice 2)
      const own = rows.filter((r) => (r.recordedByUserId ? r.recordedByUserId === ctx.userId : r.recordedBy === ctx.name)).length;
      if (own) throw new BusinessError(`You recorded or last corrected ${own} of these ${plural(own, "day", "days")}, so someone else has to approve ${plural(own, "it", "them")}. Nothing was approved.`);
      for (const dt of new Map(rows.map((r) => [iso(r.date), r.date])).values()) await assertPeriodEditable(tx, ctx.orgId, dt);
      const now = new Date();
      await tx.workRegister.updateMany({ where: { id: { in: want }, organizationId: ctx.orgId }, data: { approvalStatus: "APPROVED", approvedAt: now, approvedBy: ctx.name, approvedByUserId: ctx.userId } });
      await writeRevisions(
        tx,
        ctx,
        rows.map((r) => ({ workRegisterId: r.id, employeeId: r.employeeId, date: r.date, kind: "APPROVED" as const, before: snapshot(r), after: { ...snapshot(r), approvalStatus: "APPROVED" } })),
      );
      await logAudit(ctx, { action: "ATTENDANCE_APPROVED", entity: "WorkRegister", newValue: { days: rows.length, from: iso(rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date)), to: iso(rows.reduce((m, r) => (r.date > m ? r.date : m), rows[0].date)) } }, tx);
      return rows.length;
    },
    { timeout: 60_000 },
  );
}

/** Takes the approval back: the days wait again. A reason is needed. Same people, same limits as approving. */
export async function unapproveAttendance(ctx: Ctx, ids: string[], reason: string) {
  assertCan(ctx, "attendance.approve");
  const why = (reason ?? "").trim();
  if (why.length < 3) throw new BusinessError("Give a reason for withdrawing the approval.");
  const want = [...new Set(ids)];
  if (!want.length) throw new BusinessError("Choose at least one day.");
  return db.$transaction(
    async (tx) => {
      const rows = await tx.workRegister.findMany({ where: { id: { in: want }, organizationId: ctx.orgId } });
      if (rows.length !== want.length) throw new BusinessError("Some of these days were not found.");
      const guard = await attendanceGuard(tx, ctx.orgId);
      for (const r of rows) guard([r.clientId], r.date); // a locked client-month cannot change (D7 slice 2)
      const notApproved = rows.filter((r) => r.approvalStatus !== "APPROVED").length;
      if (notApproved) throw new BusinessError(`${notApproved} of these ${plural(notApproved, "days is", "days are")} not approved, so nothing was changed.`);
      for (const dt of new Map(rows.map((r) => [iso(r.date), r.date])).values()) await assertPeriodEditable(tx, ctx.orgId, dt);
      await tx.workRegister.updateMany({ where: { id: { in: want }, organizationId: ctx.orgId }, data: { approvalStatus: "WAITING", approvedAt: null, approvedBy: null, approvedByUserId: null } });
      await writeRevisions(
        tx,
        ctx,
        rows.map((r) => ({ workRegisterId: r.id, employeeId: r.employeeId, date: r.date, kind: "UNAPPROVED" as const, reason: why, before: snapshot(r), after: { ...snapshot(r), approvalStatus: "WAITING" } })),
      );
      await logAudit(ctx, { action: "ATTENDANCE_APPROVAL_WITHDRAWN", entity: "WorkRegister", reason: why, newValue: { days: rows.length } }, tx);
      return rows.length;
    },
    { timeout: 60_000 },
  );
}

/** The days still waiting for approval in a date range, by site. Zero when the company has not switched approval on. This is what stops a payroll. */
export async function attendanceWaiting(orgId: string, from: Date, to: Date) {
  const s = await approvalSettings(db, orgId);
  if (!s.required) return { count: 0, sites: [] as Array<{ beatId: string; beatName: string; count: number }> };
  const groups = await db.workRegister.groupBy({ by: ["beatId"], where: { organizationId: orgId, approvalStatus: "WAITING", date: { gte: from, lte: to } }, _count: { _all: true } });
  const beats = await db.beat.findMany({ where: { id: { in: groups.map((g) => g.beatId) }, organizationId: orgId }, select: { id: true, name: true } });
  const name = new Map(beats.map((b) => [b.id, b.name]));
  const sites = groups.map((g) => ({ beatId: g.beatId, beatName: name.get(g.beatId) ?? "Unknown site", count: g._count._all })).sort((a, b) => a.beatName.localeCompare(b.beatName));
  return { count: sites.reduce((n, x) => n + x.count, 0), sites };
}

/** The hard stop for payroll (no override): throws, in plain words, while any day of the pay period is waiting for approval. Does nothing when the company has not switched approval on. */
export async function enforceAttendanceApproved(orgId: string, period: { startDate: Date; endDate: Date }) {
  const w = await attendanceWaiting(orgId, period.startDate, period.endDate);
  if (!w.count) return;
  throw new BusinessError(
    `${w.count} attendance ${plural(w.count, "day is", "days are")} waiting for approval (${w.sites.map((s) => `${s.beatName}: ${s.count}`).join("; ")}). Operations must approve ${plural(w.count, "it", "them")} first; this cannot be overridden.`,
  );
}

/** The company's setting as the screens read it: whether approval is required, and the date it applies from (yyyy-mm-dd). */
export async function attendanceApprovalState(orgId: string) {
  return approvalSettings(db, orgId);
}

export interface ApprovalRow {
  id: string;
  date: string;
  employeeNumber: string;
  name: string;
  beatId: string;
  beatName: string;
  clientName: string;
  attendanceStatus: string;
  hoursWorked: number;
  overtimeHours: number;
  approval: "NOT_REQUIRED" | "WAITING" | "APPROVED";
  recordedBy: string;
  /** The viewer recorded or last corrected this day, so cannot approve it. */
  own: boolean;
  approvedBy: string | null;
  approvedAt: Date | null;
  /** The pay month of this day is already approved or locked: nothing about it can change. */
  locked: boolean;
  history: Array<{ id: string; kind: string; reason: string | null; changedBy: string; changedAt: Date; before: unknown; after: unknown }>;
}

const sameRecorder = (r: { recordedByUserId: string | null; recordedBy: string }, ctx: Ctx) => (r.recordedByUserId ? r.recordedByUserId === ctx.userId : r.recordedBy === ctx.name);

async function frozenRanges(orgId: string, from: Date, to: Date) {
  return db.payrollPeriod.findMany({ where: { organizationId: orgId, status: FROZEN, startDate: { lte: to }, endDate: { gte: from } }, select: { startDate: true, endDate: true } });
}

/** The days an approver works from, with who recorded them, whether they are the viewer's own, whether their month is closed, and the history of each. Waiting days by default. */
export async function listAttendanceForApproval(
  ctx: Ctx,
  f: { from: string; to: string; beatId?: string; status?: "WAITING" | "APPROVED" | "ALL"; take?: number },
): Promise<{ rows: ApprovalRow[]; truncated: boolean }> {
  assertCan(ctx, "attendance.approve");
  const from = d(f.from);
  const to = d(f.to);
  const take = Math.min(f.take ?? 500, 1000);
  const status = f.status ?? "WAITING";
  const found = await db.workRegister.findMany({
    where: {
      organizationId: ctx.orgId,
      date: { gte: from, lte: to },
      ...(f.beatId ? { beatId: f.beatId } : {}),
      ...(status === "ALL" ? { approvalStatus: { in: ["WAITING", "APPROVED"] } } : { approvalStatus: status }),
    },
    include: { employee: true, beat: true, client: true },
    orderBy: [{ date: "asc" }, { employee: { employeeNumber: "asc" } }],
    take: take + 1,
  });
  const truncated = found.length > take;
  const page = found.slice(0, take);
  const [frozen, revisions] = await Promise.all([
    frozenRanges(ctx.orgId, from, to),
    page.length ? db.attendanceRevision.findMany({ where: { organizationId: ctx.orgId, workRegisterId: { in: page.map((r) => r.id) } }, orderBy: [{ changedAt: "asc" }, { id: "asc" }] }) : Promise.resolve([]),
  ]);
  const byRow = new Map<string, typeof revisions>();
  for (const v of revisions) byRow.set(v.workRegisterId, [...(byRow.get(v.workRegisterId) ?? []), v]);
  const rows: ApprovalRow[] = page.map((r) => ({
    id: r.id,
    date: iso(r.date),
    employeeNumber: r.employee.employeeNumber,
    name: fullName(r.employee),
    beatId: r.beatId,
    beatName: r.beat.name,
    clientName: r.client.name,
    attendanceStatus: r.attendanceStatus,
    hoursWorked: Number(r.hoursWorked),
    overtimeHours: Number(r.overtimeHours),
    approval: r.approvalStatus,
    recordedBy: r.recordedBy,
    own: sameRecorder(r, ctx),
    approvedBy: r.approvedBy,
    approvedAt: r.approvedAt,
    locked: frozen.some((p) => p.startDate <= r.date && p.endDate >= r.date),
    history: (byRow.get(r.id) ?? []).map((v) => ({ id: v.id, kind: v.kind, reason: v.reason, changedBy: v.changedBy, changedAt: v.changedAt, before: v.before, after: v.after })),
  }));
  return { rows, truncated };
}

/** How many waiting days "approve everything waiting" reads at a time, and how many such reads it makes at most (200,000 days): the founder's answer 3 of 2026-12-18. */
export const APPROVE_WAITING_BATCH_SIZE = 5000;
export const APPROVE_WAITING_MAX_BATCHES = 40;

/**
 * Approves every waiting day in the range (and site, if given) except the days the approver recorded or last corrected and the days in a month whose payroll is closed, and says how many of each were left.
 * It reads the waiting days in a fixed order (date, then id) in batches and carries on from where the last batch ended until none are left, so a big company is not silently cut at 5,000 days. A day it
 * skips stays waiting, so each batch starts AFTER the last day of the one before (never "again from the top"). At the safety limit it stops and says how many waiting days it did not reach (`notReached`,
 * absent otherwise). The batch size and the limit can be passed in so a test can exercise the batching with a handful of days.
 */
export async function approveWaiting(
  ctx: Ctx,
  f: { from: string; to: string; beatId?: string },
  limits: { batchSize?: number; maxBatches?: number } = {},
) {
  assertCan(ctx, "attendance.approve");
  const batchSize = limits.batchSize ?? APPROVE_WAITING_BATCH_SIZE;
  const maxBatches = limits.maxBatches ?? APPROVE_WAITING_MAX_BATCHES;
  const from = d(f.from);
  const to = d(f.to);
  const where = { organizationId: ctx.orgId, approvalStatus: "WAITING" as const, date: { gte: from, lte: to }, ...(f.beatId ? { beatId: f.beatId } : {}) };
  const frozen = await frozenRanges(ctx.orgId, from, to);
  let skippedOwn = 0;
  let skippedLocked = 0;
  let approved = 0;
  // the last day looked at, as (date, id): the next batch is the waiting days strictly after it (a plain "after this one" test, which still works when that day has just been approved and no longer waits)
  let last: { date: Date; id: string } | undefined;
  let batches = 0;
  let more = true;
  while (more && batches < maxBatches) {
    const waiting = await db.workRegister.findMany({
      where: last ? { ...where, OR: [{ date: { gt: last.date } }, { date: last.date, id: { gt: last.id } }] } : where,
      select: { id: true, date: true, recordedBy: true, recordedByUserId: true },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      take: batchSize,
    });
    batches++;
    more = waiting.length === batchSize;
    if (waiting.length === 0) break;
    last = { date: waiting[waiting.length - 1].date, id: waiting[waiting.length - 1].id };
    const ids: string[] = [];
    for (const r of waiting) {
      if (frozen.some((p) => p.startDate <= r.date && p.endDate >= r.date)) skippedLocked++;
      else if (sameRecorder(r, ctx)) skippedOwn++;
      else ids.push(r.id);
    }
    if (ids.length) approved += await approveAttendance(ctx, ids);
  }
  if (more && last) {
    // the limit stopped it: count the waiting days after the last one it looked at (the days it skipped are not counted again)
    const notReached = await db.workRegister.count({ where: { ...where, OR: [{ date: { gt: last.date } }, { date: last.date, id: { gt: last.id } }] } });
    if (notReached > 0) return { approved, skippedOwn, skippedLocked, notReached };
  }
  return { approved, skippedOwn, skippedLocked };
}

/** The history of one day (corrections with the original, approvals, withdrawals), oldest first. */
export async function attendanceHistory(ctx: Ctx, workRegisterId: string) {
  assertCan(ctx, "operations.view");
  return revisionsOf(db, ctx.orgId, workRegisterId);
}
