"use server";
import { actFor } from "./_run";
import * as svc from "@/server/services/punches";
const act = actFor("punches.ts");

type V = Record<string, unknown>;
const PAGE = "/operations/punches";
const text = (v: unknown) => (typeof v === "string" ? v : "");
const orNull = (v: unknown) => text(v).trim() || null;

/** Records that a person arrived or left. `date` and `time` are Nigerian clock time; `deviceAt` is the recording device's own clock. Display only: pay and hours are untouched. */
export async function recordPunchAction(v: V) {
  return act("attendance.record", async (ctx) => {
    const r = await svc.recordPunch(ctx, { kind: text(v.kind), employeeId: text(v.employeeId), beatId: text(v.beatId), punchedAt: `${text(v.date).trim()}T${text(v.time).trim()}`, source: text(v.source), deviceAt: orNull(v.deviceAt) });
    return { message: r.clockSkewed ? "Recorded. The device clock differs from the server clock by more than 5 minutes, so it is flagged." : "Recorded." };
  }, [PAGE]);
}

export async function correctPunchAction(v: V) {
  return act("attendance.approve", async (ctx) => {
    await svc.correctPunch(ctx, text(v.punchId), { punchedAt: text(v.punchedAt).trim(), reason: text(v.reason) });
    return { message: "Corrected. The original is kept for the record." };
  }, [PAGE]);
}

export async function setPunchTimesEnabledAction(enabled: boolean) {
  return act("settings.manage", async (ctx) => {
    await svc.setPunchTimesEnabled(ctx, Boolean(enabled));
    return { message: enabled ? "Punch times are switched on." : "Punch times are switched off. Times already recorded are kept." };
  }, [PAGE]);
}
