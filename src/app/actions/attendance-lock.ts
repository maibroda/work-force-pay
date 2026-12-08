"use server";
import { actFor } from "./_run";
import * as svc from "@/server/services/attendance-lock";
const act = actFor("attendance-lock.ts");

const PAGE = "/operations/attendance-lock";

/** Locks a client's attendance for a finished month. The service checks the right to approve, the switch, that nothing is waiting, and that the person did not record or correct those days. */
export async function lockAttendanceAction(clientId: string, month: string) {
  return act("attendance.approve", async (ctx) => {
    const l = await svc.lockAttendancePeriod(ctx, { clientId, month });
    return { message: `Locked: ${l.dayCount} ${l.dayCount === 1 ? "day" : "days"} for ${l.clientName ?? "the client"}.` };
  }, [PAGE, "/operations/attendance-approval", "/operations/work-register"]);
}

export async function unlockAttendanceAction(lockId: string, reason?: string) {
  return act("attendance.approve", async (ctx) => {
    await svc.unlockAttendancePeriod(ctx, lockId, reason ?? "");
    return { message: "Unlocked. The lock stays in the history." };
  }, [PAGE, "/operations/attendance-approval", "/operations/work-register"]);
}

export async function setAttendanceLockEnabledAction(enabled: boolean) {
  return act("settings.manage", async (ctx) => {
    await svc.setAttendanceLockEnabled(ctx, Boolean(enabled));
    return { message: enabled ? "The attendance lock is switched on." : "The attendance lock is switched off. Locks already made stay in force." };
  }, [PAGE]);
}
