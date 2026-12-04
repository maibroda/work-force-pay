import type { Ctx } from "@/lib/auth/context";
import { checkShift, crossesMidnight, formatClock, paidMinutes, shiftMinutes, type ShiftInput } from "@/lib/shifts";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

/**
 * The company's own list of shift definitions (D3, slice 1): a code, a start and an end on the clock, an unpaid break and a night flag.
 * It describes a shift and never pays anyone; rosters (the next slice) will refer to it. Anyone who can see operations can read the list
 * (`operations.view`); whoever manages operations changes it (`operations.manage`). A shift is retired, never deleted, and its code never changes.
 * Every query is for the caller's company only. Audit entries carry ids, the shift's code and the names of the fields changed.
 */
export type ShiftDefinitionInput = ShiftInput;

async function findOwn(ctx: Ctx, id: string, tx: Tx = db) {
  const row = await tx.shiftDefinition.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!row) throw new BusinessError("Shift not found.");
  return row;
}

/** What a screen needs about a stored shift: the row plus the figures worked out from its times. */
function withFigures<T extends { startMinute: number; endMinute: number; unpaidBreakMinutes: number }>(row: T) {
  return {
    ...row,
    crossesMidnight: crossesMidnight(row.startMinute, row.endMinute),
    lengthMinutes: shiftMinutes(row.startMinute, row.endMinute),
    paidMinutes: paidMinutes(row.startMinute, row.endMinute, row.unpaidBreakMinutes),
  };
}

/** The list by code. `activeOnly` is what a roster can be given. */
export async function listShiftDefinitions(ctx: Ctx, opts: { activeOnly?: boolean } = {}) {
  assertCan(ctx, "operations.view");
  const rows = await db.shiftDefinition.findMany({ where: { organizationId: ctx.orgId, ...(opts.activeOnly ? { active: true } : {}) }, orderBy: { code: "asc" } });
  return rows.map(withFigures);
}

export async function createShiftDefinition(ctx: Ctx, raw: ShiftDefinitionInput) {
  assertCan(ctx, "operations.manage");
  const c = checkShift(raw);
  if (!c.ok) throw new BusinessError(c.message);
  const v = c.value;
  return db.$transaction(async (tx) => {
    // The code is unique within the company whatever its letter case; the check is on the cleaned code.
    if (await tx.shiftDefinition.findFirst({ where: { organizationId: ctx.orgId, code: v.code }, select: { id: true } }))
      throw new BusinessError(`The code ${v.code} is already used by another shift. Choose a different code.`);
    const row = await tx.shiftDefinition.create({ data: { organizationId: ctx.orgId, ...v, createdBy: ctx.name } });
    await logAudit(ctx, { action: "SHIFT_DEFINITION_CREATED", entity: "ShiftDefinition", entityId: row.id, newValue: { code: row.code, fields: ["code", "name", "startMinute", "endMinute", "unpaidBreakMinutes", "isNight"] } }, tx);
    return withFigures(row);
  });
}

/** Changes the name, the times, the break and the night flag. The code never changes. */
export async function updateShiftDefinition(ctx: Ctx, id: string, raw: Partial<Omit<ShiftDefinitionInput, "code">>) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const old = await findOwn(ctx, id, tx);
    const merged: ShiftInput = {
      code: old.code,
      name: raw.name ?? old.name,
      start: raw.start ?? formatClock(old.startMinute),
      end: raw.end ?? formatClock(old.endMinute),
      unpaidBreakMinutes: raw.unpaidBreakMinutes ?? old.unpaidBreakMinutes,
      isNight: raw.isNight ?? old.isNight,
    };
    const c = checkShift(merged);
    if (!c.ok) throw new BusinessError(c.message);
    const v = c.value;
    const fields = (["name", "startMinute", "endMinute", "unpaidBreakMinutes", "isNight"] as const).filter((f) => v[f] !== old[f]);
    if (fields.length === 0) return withFigures(old);
    const row = await tx.shiftDefinition.update({ where: { id }, data: { name: v.name, startMinute: v.startMinute, endMinute: v.endMinute, unpaidBreakMinutes: v.unpaidBreakMinutes, isNight: v.isNight } });
    await logAudit(ctx, { action: "SHIFT_DEFINITION_UPDATED", entity: "ShiftDefinition", entityId: id, newValue: { code: old.code, fields } }, tx);
    return withFigures(row);
  });
}

/** Retires a shift (it can no longer be chosen for a roster) or brings it back. */
export async function setShiftDefinitionActive(ctx: Ctx, id: string, active: boolean) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const old = await findOwn(ctx, id, tx);
    if (old.active === active) return withFigures(old);
    const row = await tx.shiftDefinition.update({ where: { id }, data: { active } });
    await logAudit(ctx, { action: active ? "SHIFT_DEFINITION_REACTIVATED" : "SHIFT_DEFINITION_RETIRED", entity: "ShiftDefinition", entityId: id, newValue: { code: old.code, fields: ["active"] } }, tx);
    return withFigures(row);
  });
}

