import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { assertPeriodEditable, FROZEN } from "./operations";
import { approvalSettings, LEAVE_APPROVER, revisionsOf, snapshot, writeRevisions } from "./attendance-history";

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
      const open: Prisma.WorkRegisterWhereInput = {
        organizationId: ctx.orgId,
        approvalStatus: "NOT_REQUIRED",
        date: { gte: d(startIso) },
        ...(frozen.length ? { NOT: { OR: frozen.map((p) => ({ date: { gte: p.startDate, lte: p.endDate } })) } } : {}),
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

/** The history of one day (corrections with the original, approvals, withdrawals), oldest first. */
export async function attendanceHistory(ctx: Ctx, workRegisterId: string) {
  assertCan(ctx, "operations.view");
  return revisionsOf(db, ctx.orgId, workRegisterId);
}
