"use server";
import { actFor } from "./_run";
import * as svc from "@/server/services/roster-exceptions";
const act = actFor("roster-exceptions.ts");

type V = Record<string, unknown>;
const EXC = "/operations/roster-exceptions";
const PLANS = "/operations/roster-plans";
const text = (v: unknown) => (typeof v === "string" ? v : "");
const orNull = (v: unknown) => text(v).trim() || null;

/** Asks for a swap, a cover or a 24-hour double on a roster. It changes nothing until someone else approves. */
export async function requestRosterExceptionAction(rosterId: string, v: V) {
  return act("operations.manage", async (ctx) => {
    await svc.requestException(ctx, rosterId, { kind: text(v.kind), employeeId: text(v.employeeId), date: text(v.date), otherEmployeeId: orNull(v.otherEmployeeId), otherDate: orNull(v.otherDate), extraShiftDefinitionId: orNull(v.extraShiftDefinitionId), reason: text(v.reason) });
    return { message: "Request sent. The roster does not change until someone else approves it." };
  }, [EXC, PLANS]);
}

export async function cancelRosterExceptionAction(id: string) {
  return act("operations.manage", async (ctx) => {
    await svc.cancelException(ctx, id);
    return { message: "Request cancelled. The roster was not changed." };
  }, [EXC, PLANS]);
}

/** Approving changes the roster plan in one step; it never changes attendance, deployments or pay. */
export async function approveRosterExceptionAction(id: string, note?: string) {
  return act("attendance.approve", async (ctx) => {
    await svc.decideException(ctx, id, "APPROVE", note);
    return { message: "Approved. The roster plan has been changed." };
  }, [EXC, PLANS]);
}

export async function rejectRosterExceptionAction(id: string, note?: string) {
  return act("attendance.approve", async (ctx) => {
    await svc.decideException(ctx, id, "REJECT", note);
    return { message: "Rejected. The roster was not changed." };
  }, [EXC, PLANS]);
}

export async function setRosterExceptionsEnabledAction(enabled: boolean) {
  return act("settings.manage", async (ctx) => {
    await svc.setRosterExceptionsEnabled(ctx, Boolean(enabled));
    return { message: enabled ? "Roster exceptions are switched on." : "Roster exceptions are switched off. Requests already made are kept." };
  }, [EXC, PLANS]);
}
