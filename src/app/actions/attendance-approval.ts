"use server";
import { actFor } from "./_run";
import * as svc from "@/server/services/attendance-approval";
const act = actFor("attendance-approval.ts");

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Approves the chosen days. The service refuses days the caller recorded, another company's days and a closed month. */
export async function approveAttendanceAction(ids: string[]) {
  return act(
    "attendance.approve",
    async (ctx) => {
      const n = await svc.approveAttendance(ctx, ids);
      return { message: `${n} ${plural(n, "day", "days")} approved.` };
    },
    ["/operations", "/payroll"],
  );
}

/** Approves everything waiting in the range except the caller's own days and closed months. */
export async function approveWaitingAttendanceAction(f: { from: string; to: string; beatId?: string }) {
  return act(
    "attendance.approve",
    async (ctx) => {
      const r = await svc.approveWaiting(ctx, f);
      const left = [r.skippedOwn ? `${r.skippedOwn} you recorded yourself` : "", r.skippedLocked ? `${r.skippedLocked} in a month whose payroll is closed` : ""].filter(Boolean);
      const more = "notReached" in r && r.notReached ? ` It stopped at its safety limit: ${r.notReached} more ${plural(r.notReached, "day is", "days are")} still waiting and not yet looked at. Run it again to carry on.` : "";
      return { message: `${r.approved} ${plural(r.approved, "day", "days")} approved${left.length ? `; left waiting: ${left.join(" and ")}` : ""}.${more}` };
    },
    ["/operations", "/payroll"],
  );
}

/** Takes approvals back (the days wait again). A reason is needed. */
export async function unapproveAttendanceAction(ids: string[], reason?: string) {
  return act(
    "attendance.approve",
    async (ctx) => {
      const n = await svc.unapproveAttendance(ctx, ids, reason ?? "");
      return { message: `Approval withdrawn for ${n} ${plural(n, "day", "days")}; they wait for approval again.` };
    },
    ["/operations", "/payroll"],
  );
}

/** Switches the company's attendance approval on or off (administrators with the settings right). `from` is the first day it applies to. */
export async function setAttendanceApprovalAction(required: boolean, from?: string) {
  return act(
    "settings.manage",
    async (ctx) => {
      const r = await svc.setAttendanceApprovalRequired(ctx, required, from || undefined);
      return {
        message: required
          ? `Attendance approval is on from ${r.from}: ${r.waiting} recorded ${plural(r.waiting, "day now waits", "days now wait")} for approval.`
          : "Attendance approval is off. Nothing waits for approval and payroll is no longer held up by it.",
      };
    },
    ["/operations", "/payroll", "/settings", "/supervisor"],
  );
}
