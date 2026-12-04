"use server";
import { actFor } from "./_run";
import * as shifts from "@/server/services/shift-definitions";
const act = actFor("shift-definitions.ts");

type V = Record<string, unknown>;
const PATHS = ["/operations/shifts"];
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : 0);
const yes = (v: unknown) => v === true || v === "true" || v === "on" || v === "yes";

export async function createShiftAction(v: V) {
  return act("operations.manage", async (ctx) => {
    const row = await shifts.createShiftDefinition(ctx, { code: text(v.code), name: text(v.name), start: text(v.start), end: text(v.end), unpaidBreakMinutes: num(v.unpaidBreakMinutes), isNight: yes(v.isNight) });
    return { message: `Shift ${row.code} added.` };
  }, PATHS);
}

/** A blank field leaves that detail as it is. The code never changes. */
export async function updateShiftAction(v: V) {
  return act("operations.manage", async (ctx) => {
    const name = text(v.name).trim();
    const start = text(v.start).trim();
    const end = text(v.end).trim();
    const brk = text(v.unpaidBreakMinutes).trim();
    const night = text(v.isNight);
    const row = await shifts.updateShiftDefinition(ctx, text(v.shiftId), {
      ...(name ? { name } : {}),
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      ...(brk ? { unpaidBreakMinutes: Number(brk) } : {}),
      ...(night === "yes" || night === "no" ? { isNight: night === "yes" } : {}),
    });
    return { message: `Shift ${row.code} saved.` };
  }, PATHS);
}

export async function setShiftActiveAction(id: string, active: boolean) {
  return act("operations.manage", async (ctx) => {
    await shifts.setShiftDefinitionActive(ctx, id, active);
    return { message: active ? "Brought back: it can be chosen again." : "Retired: it can no longer be chosen. Nothing already recorded changes." };
  }, PATHS);
}
