import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { checkCoverage, describeWindow, uncoveredWindows, validateRequirementCells, type CoverageWarning, type RequirementCell } from "@/lib/roster-coverage";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

/**
 * What a site needs on each shift each weekday (D3, slice 3b), and the coverage warnings on rosters that follow from it. Warnings are worked out when asked,
 * from the rosters as they are: nothing is stored about them, nothing is blocked and nothing is paid. Anyone who can see operations can read; whoever manages
 * operations sets the requirements. Every query is for the caller's company only. The audit entry carries the site's id and how many lines were saved.
 */
async function ownBeat(ctx: Ctx, beatId: string, tx: Tx = db) {
  const beat = await tx.beat.findFirst({ where: { id: beatId, organizationId: ctx.orgId }, select: { id: true, code: true, name: true, startDate: true, endDate: true } });
  if (!beat) throw new BusinessError("Site not found.");
  return beat;
}

export async function listBeatRequirements(ctx: Ctx, beatId: string) {
  assertCan(ctx, "operations.view");
  await ownBeat(ctx, beatId);
  const [rows, shifts] = await Promise.all([
    db.beatShiftRequirement.findMany({ where: { organizationId: ctx.orgId, beatId }, include: { shiftDefinition: { select: { code: true, active: true } } } }),
    db.shiftDefinition.findMany({ where: { organizationId: ctx.orgId }, orderBy: { code: "asc" } }),
  ]);
  const cells = rows
    .map((r) => ({ shiftDefinitionId: r.shiftDefinitionId, shiftCode: r.shiftDefinition.code, shiftActive: r.shiftDefinition.active, weekday: r.weekday, requiredCount: r.requiredCount }))
    .sort((a, b) => a.weekday - b.weekday || a.shiftCode.localeCompare(b.shiftCode));
  const windows = uncoveredWindows(cells, shifts.map((s) => ({ id: s.id, code: s.code, startMinute: s.startMinute, endMinute: s.endMinute, active: s.active })));
  return {
    cells,
    gaps: windows ? windows.map(describeWindow) : null,
    shifts: shifts.filter((s) => s.active).map((s) => ({ id: s.id, code: s.code, name: s.name, startMinute: s.startMinute, endMinute: s.endMinute })),
  };
}

/** Replaces everything the site needs with these lines (a day left out needs nobody). Only active shifts of this company can be used. */
export async function setBeatRequirements(ctx: Ctx, beatId: string, cells: RequirementCell[]) {
  assertCan(ctx, "operations.manage");
  const lines = cells.map((c) => ({ shiftDefinitionId: String(c.shiftDefinitionId), weekday: Number(c.weekday), requiredCount: Number(c.requiredCount) }));
  const bad = validateRequirementCells(lines);
  if (bad) throw new BusinessError(bad);
  return db.$transaction(async (tx) => {
    const beat = await ownBeat(ctx, beatId, tx);
    const ids = [...new Set(lines.map((l) => l.shiftDefinitionId))];
    const shifts = await tx.shiftDefinition.findMany({ where: { id: { in: ids }, organizationId: ctx.orgId }, select: { id: true, code: true, active: true } });
    if (shifts.length !== ids.length) throw new BusinessError("Shift not found.");
    const retired = shifts.find((s) => !s.active);
    if (retired) throw new BusinessError(`The shift ${retired.code} is retired and cannot be required. Choose an active shift.`);
    await tx.beatShiftRequirement.deleteMany({ where: { beatId: beat.id, organizationId: ctx.orgId } });
    if (lines.length) await tx.beatShiftRequirement.createMany({ data: lines.map((l) => ({ organizationId: ctx.orgId, beatId: beat.id, ...l, updatedBy: ctx.name })) });
    await logAudit(ctx, { action: "BEAT_SHIFT_REQUIREMENTS_SET", entity: "Beat", entityId: beat.id, newValue: { lines: lines.length, fields: ["requirements"] } }, tx);
    return { lines: lines.length };
  });
}

/**
 * Days and shifts of this roster where the site has fewer people planned than it needs. People are counted over EVERY roster of the site (draft, published or
 * locked) on the roster's days, once each. A site with no requirements has no warnings.
 */
export async function computeCoverageWarnings(ctx: Ctx, rosterId: string, tx: Tx = db): Promise<CoverageWarning[]> {
  const roster = await tx.roster.findFirst({ where: { id: rosterId, organizationId: ctx.orgId }, select: { beatId: true, startDate: true, endDate: true, beat: { select: { startDate: true, endDate: true } } } });
  if (!roster) throw new BusinessError("Roster not found.");
  const reqs = await tx.beatShiftRequirement.findMany({ where: { organizationId: ctx.orgId, beatId: roster.beatId } });
  if (!reqs.length) return [];
  const [shifts, entries] = await Promise.all([
    tx.shiftDefinition.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(reqs.map((r) => r.shiftDefinitionId))] } } }),
    tx.rosterEntry.findMany({
      where: { organizationId: ctx.orgId, roster: { beatId: roster.beatId }, date: { gte: roster.startDate, lte: roster.endDate }, shiftDefinitionId: { not: null } },
      select: { employeeId: true, date: true, shiftDefinitionId: true, extraShiftDefinitionId: true },
    }),
  ]);
  return checkCoverage({
    from: iso(roster.startDate),
    to: iso(roster.endDate),
    siteStart: roster.beat.startDate ? iso(roster.beat.startDate) : null,
    siteEnd: roster.beat.endDate ? iso(roster.beat.endDate) : null,
    requirements: reqs.map((r) => ({ shiftDefinitionId: r.shiftDefinitionId, weekday: r.weekday, requiredCount: r.requiredCount })),
    shifts: shifts.map((s) => ({ id: s.id, code: s.code, startMinute: s.startMinute, endMinute: s.endMinute, active: s.active })),
    entries: entries.flatMap((e) => [{ employeeId: e.employeeId, date: iso(e.date), shiftDefinitionId: e.shiftDefinitionId }, ...(e.extraShiftDefinitionId ? [{ employeeId: e.employeeId, date: iso(e.date), shiftDefinitionId: e.extraShiftDefinitionId }] : [])]),
  });
}
