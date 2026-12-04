import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { type ApprovalStatus, statusForDay } from "@/lib/attendance-approval";
import type { Tx } from "./_base";

/** Written as the approver on a day that an approved leave request wrote into the register: nobody needs to approve it again. */
export const LEAVE_APPROVER = "Approved leave (automatic)";

/** The company's attendance approval setting: whether it is on, and the date it applies from. */
export async function approvalSettings(tx: Tx, orgId: string) {
  const o = await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { attendanceApprovalRequired: true, attendanceApprovalFrom: true } });
  return { required: o.attendanceApprovalRequired, from: o.attendanceApprovalFrom ? iso(o.attendanceApprovalFrom) : null };
}

export type Settings = Awaited<ReturnType<typeof approvalSettings>>;

/** Where a day starts (or goes back to) under the company's setting. */
export const startStatus = (s: Settings, day: string): ApprovalStatus => statusForDay({ required: s.required, from: s.from, day });

type RegisterRow = {
  beatId: string;
  shift: string;
  attendanceStatus: string;
  hoursWorked: Prisma.Decimal | number;
  overtimeHours: Prisma.Decimal | number;
  supervisor: string | null;
  remarks: string | null;
  approvalStatus: string;
};

/** A day as it is kept in the history: what pay and billing read, the notes, and the approval state. Hours are plain numbers. */
export function snapshot(r: RegisterRow) {
  return {
    beatId: r.beatId,
    shift: r.shift,
    attendanceStatus: r.attendanceStatus,
    hoursWorked: Number(r.hoursWorked),
    overtimeHours: Number(r.overtimeHours),
    supervisor: r.supervisor,
    remarks: r.remarks,
    approvalStatus: r.approvalStatus,
  };
}

export interface RevisionInput {
  workRegisterId: string;
  employeeId: string;
  date: Date;
  kind: "CORRECTION" | "APPROVED" | "UNAPPROVED";
  reason?: string | null;
  before: Prisma.InputJsonValue;
  after: Prisma.InputJsonValue;
}

/** Appends to the attendance history (the database refuses to change or delete these rows afterwards). */
export async function writeRevisions(tx: Tx, ctx: Ctx, items: RevisionInput[]) {
  if (!items.length) return;
  await tx.attendanceRevision.createMany({
    data: items.map((i) => ({
      organizationId: ctx.orgId,
      workRegisterId: i.workRegisterId,
      employeeId: i.employeeId,
      date: i.date,
      kind: i.kind,
      reason: i.reason?.trim() || null,
      before: i.before,
      after: i.after,
      changedBy: ctx.name,
      changedByUserId: ctx.userId,
    })),
  });
}

/** The history of one day, oldest first. */
export async function revisionsOf(tx: Tx, orgId: string, workRegisterId: string) {
  return tx.attendanceRevision.findMany({ where: { organizationId: orgId, workRegisterId }, orderBy: [{ changedAt: "asc" }, { id: "asc" }] });
}
