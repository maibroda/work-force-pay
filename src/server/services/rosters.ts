import type { Ctx } from "@/lib/auth/context";
import { d, eachDay, fmtShort, iso } from "@/lib/dates";
import { cellKey, checkRosterRange, parseRosterImportRows, ROTATION_MAX_WEEKS, rotationShiftOn, type RawRosterRow, type RosterImportError } from "@/lib/rosters";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { computeRosterWarnings } from "./roster-checks";
import { computeCoverageWarnings } from "./roster-requirements";
import { computePairingWarnings } from "./roster-pairing";

/**
 * Rosters (D3, slice 2): a plan of who works which shift at one site over a range of dates. A roster is a PLAN ONLY: nothing here pays anyone
 * or changes attendance, a deployment or a payroll. Anyone who can see operations can read (`operations.view`); whoever manages operations changes
 * them (`operations.manage`). A roster is a draft (editable), published (the plan in force for its site and dates; it can go back to draft) or
 * locked (frozen for good). Only people deployed to the site on a date can be rostered on it. Every query is for the caller's company only.
 * Audit entries carry ids, counts and names of fields, never personal values.
 */
export interface RotationCell {
  week: number;
  weekday: number;
  shiftDefinitionId: string | null;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

// ---------- rotations ----------

export async function listRotations(ctx: Ctx) {
  assertCan(ctx, "operations.view");
  const rows = await db.rosterRotation.findMany({ where: { organizationId: ctx.orgId }, include: { slots: true }, orderBy: { name: "asc" } });
  return rows.map(({ slots, ...r }) => ({ ...r, cells: slots.map((s) => ({ week: s.week, weekday: s.weekday, shiftDefinitionId: s.shiftDefinitionId })) }));
}

async function ownRotation(ctx: Ctx, id: string, tx: Tx = db) {
  const r = await tx.rosterRotation.findFirst({ where: { id, organizationId: ctx.orgId }, include: { slots: true } });
  if (!r) throw new BusinessError("Rotation not found.");
  return r;
}

export async function createRotation(ctx: Ctx, raw: { name: string; cycleWeeks: number }) {
  assertCan(ctx, "operations.manage");
  const name = text(raw.name);
  if (!name) throw new BusinessError("The rotation's name is required.");
  if (name.length > 60) throw new BusinessError("The rotation's name can be at most 60 characters.");
  const weeks = raw.cycleWeeks;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > ROTATION_MAX_WEEKS) throw new BusinessError(`The cycle must be a whole number of weeks, from 1 to ${ROTATION_MAX_WEEKS}.`);
  return db.$transaction(async (tx) => {
    if (await tx.rosterRotation.findFirst({ where: { organizationId: ctx.orgId, name: { equals: name, mode: "insensitive" } }, select: { id: true } }))
      throw new BusinessError(`A rotation called ${name} already exists.`);
    const row = await tx.rosterRotation.create({ data: { organizationId: ctx.orgId, name, cycleWeeks: weeks, createdBy: ctx.name } });
    await logAudit(ctx, { action: "ROSTER_ROTATION_CREATED", entity: "RosterRotation", entityId: row.id, newValue: { cycleWeeks: weeks, fields: ["name", "cycleWeeks"] } }, tx);
    return row;
  });
}

/** Sets the whole pattern: the cells given are the shifts, every other weekday of the cycle is a day off. Only active shifts of this company can be used. */
export async function setRotationPattern(ctx: Ctx, rotationId: string, cells: RotationCell[]) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const rot = await ownRotation(ctx, rotationId, tx);
    const seen = new Set<string>();
    for (const c of cells) {
      if (!Number.isInteger(c.week) || c.week < 0 || c.week >= rot.cycleWeeks) throw new BusinessError(`A week of this rotation is from 1 to ${rot.cycleWeeks}; week ${c.week + 1} does not exist.`);
      if (!Number.isInteger(c.weekday) || c.weekday < 0 || c.weekday > 6) throw new BusinessError("A day of the week must be from Monday (0) to Sunday (6).");
      const key = cellKey(c.week, c.weekday);
      if (seen.has(key)) throw new BusinessError("A day appears twice in the pattern.");
      seen.add(key);
    }
    const ids = [...new Set(cells.map((c) => c.shiftDefinitionId).filter((x): x is string => !!x))];
    const shifts = await tx.shiftDefinition.findMany({ where: { id: { in: ids }, organizationId: ctx.orgId } });
    if (shifts.length !== ids.length) throw new BusinessError("One of the shifts was not found in your company's list.");
    const retired = shifts.find((s) => !s.active);
    if (retired) throw new BusinessError(`Shift ${retired.code} is retired and cannot be used. Bring it back first, or choose another.`);
    await tx.rosterRotationSlot.deleteMany({ where: { rotationId } });
    const withShift = cells.filter((c) => c.shiftDefinitionId);
    if (withShift.length) await tx.rosterRotationSlot.createMany({ data: withShift.map((c) => ({ rotationId, week: c.week, weekday: c.weekday, shiftDefinitionId: c.shiftDefinitionId })) });
    await logAudit(ctx, { action: "ROSTER_ROTATION_PATTERN_SET", entity: "RosterRotation", entityId: rotationId, newValue: { shiftDays: withShift.length, fields: ["slots"] } }, tx);
    return { rotationId, shiftDays: withShift.length };
  });
}

// ---------- rosters ----------

async function ownRoster(ctx: Ctx, id: string, tx: Tx = db) {
  const r = await tx.roster.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!r) throw new BusinessError("Roster not found.");
  return r;
}

function mustBeDraft(r: { status: string }) {
  if (r.status !== "DRAFT") throw new BusinessError(`Only a draft roster can be changed; this one is ${r.status === "LOCKED" ? "locked" : "published"}.${r.status === "PUBLISHED" ? " Take it back to draft first." : ""}`);
}

export async function listRosters(ctx: Ctx, f: { beatId?: string } = {}) {
  assertCan(ctx, "operations.view");
  const rows = await db.roster.findMany({
    where: { organizationId: ctx.orgId, ...(f.beatId ? { beatId: f.beatId } : {}) },
    include: { beat: { select: { name: true, code: true } }, _count: { select: { entries: true } } },
    orderBy: [{ startDate: "desc" }, { name: "asc" }],
  });
  return rows.map(({ _count, ...r }) => ({ ...r, entryCount: _count.entries }));
}

export async function getRoster(ctx: Ctx, id: string) {
  assertCan(ctx, "operations.view");
  const r = await db.roster.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: {
      beat: { select: { id: true, name: true, code: true } },
      entries: { include: { employee: { select: { employeeNumber: true, firstName: true, lastName: true } }, shiftDefinition: { select: { code: true, name: true } }, extraShiftDefinition: { select: { code: true } } }, orderBy: [{ date: "asc" }] },
    },
  });
  if (!r) throw new BusinessError("Roster not found.");
  return r;
}

export async function createRoster(ctx: Ctx, raw: { beatId: string; name: string; startDate: string; endDate: string }) {
  assertCan(ctx, "operations.manage");
  const name = text(raw.name);
  if (!name) throw new BusinessError("The roster's name is required.");
  if (name.length > 80) throw new BusinessError("The roster's name can be at most 80 characters.");
  const bad = checkRosterRange(raw.startDate, raw.endDate);
  if (bad) throw new BusinessError(bad);
  return db.$transaction(async (tx) => {
    const beat = await tx.beat.findFirst({ where: { id: raw.beatId, organizationId: ctx.orgId }, select: { id: true } });
    if (!beat) throw new BusinessError("Site not found.");
    const row = await tx.roster.create({ data: { organizationId: ctx.orgId, beatId: beat.id, name, startDate: d(raw.startDate), endDate: d(raw.endDate), createdBy: ctx.name } });
    await logAudit(ctx, { action: "ROSTER_CREATED", entity: "Roster", entityId: row.id, newValue: { beatId: beat.id, fields: ["name", "startDate", "endDate"] } }, tx);
    return row;
  });
}

/** People who are deployed to the roster's site on a date (a deployment replaced on its own start day does not count). */
export async function deploymentsAtSite(tx: Tx, ctx: Ctx, beatId: string, employeeIds: string[], from: Date, to: Date) {
  return tx.deployment.findMany({
    where: { organizationId: ctx.orgId, beatId, employeeId: { in: employeeIds }, replacedByDeploymentId: null, startDate: { lte: to }, OR: [{ endDate: null }, { endDate: { gte: from } }] },
    select: { employeeId: true, startDate: true, endDate: true },
  });
}
type SiteDeployment = Awaited<ReturnType<typeof deploymentsAtSite>>[number];
export const deployedOn = (deps: SiteDeployment[], employeeId: string, date: Date) => deps.some((x) => x.employeeId === employeeId && x.startDate <= date && (!x.endDate || x.endDate >= date));

/** Fills a draft from a rotation, for the people given and their starting weeks. Replaces what was generated before for those people; never what was typed or imported. */
export async function generateFromRotation(ctx: Ctx, rosterId: string, raw: { rotationId: string; anchorDate: string; assignments: Array<{ employeeId: string; weekOffset: number }> }) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    mustBeDraft(roster);
    const rot = await ownRotation(ctx, raw.rotationId, tx);
    const bad = checkRosterRange(raw.anchorDate, raw.anchorDate);
    if (bad) throw new BusinessError("The anchor date (the week the pattern starts) must be a date such as 2027-03-01.");
    const people = [...new Map(raw.assignments.map((a) => [a.employeeId, a])).values()];
    for (const a of people) if (!Number.isInteger(a.weekOffset)) throw new BusinessError("The starting week must be a whole number.");
    const emps = await tx.employee.findMany({ where: { id: { in: people.map((p) => p.employeeId) }, organizationId: ctx.orgId }, select: { id: true } });
    if (emps.length !== people.length) throw new BusinessError("One of the people was not found in your company.");
    const shiftIds = [...new Set(rot.slots.map((s) => s.shiftDefinitionId).filter((x): x is string => !!x))];
    const shifts = await tx.shiftDefinition.findMany({ where: { id: { in: shiftIds }, organizationId: ctx.orgId } });
    const retired = shifts.find((s) => !s.active);
    if (retired) throw new BusinessError(`The rotation uses shift ${retired.code}, which is retired. Change the pattern or bring the shift back.`);
    const cells = new Map<string, string | null>(rot.slots.map((s) => [cellKey(s.week, s.weekday), s.shiftDefinitionId]));
    const ids = people.map((p) => p.employeeId);
    const deps = await deploymentsAtSite(tx, ctx, roster.beatId, ids, roster.startDate, roster.endDate);
    const days = eachDay(roster.startDate, roster.endDate);
    const typed = await tx.rosterEntry.findMany({ where: { rosterId, employeeId: { in: ids }, source: { not: "GENERATED" } }, select: { employeeId: true, date: true } });
    const typedKeys = new Set(typed.map((t) => `${t.employeeId}|${iso(t.date)}`));
    const removed = await tx.rosterEntry.deleteMany({ where: { rosterId, employeeId: { in: ids }, source: "GENERATED" } });
    const anchor = d(raw.anchorDate);
    const data: Array<{ organizationId: string; rosterId: string; employeeId: string; date: Date; shiftDefinitionId: string; source: "GENERATED" }> = [];
    let skippedNotDeployed = 0;
    let keptTyped = 0;
    for (const p of people)
      for (const day of days) {
        const shiftId = rotationShiftOn(rot.cycleWeeks, cells, anchor, p.weekOffset, day);
        if (!shiftId) continue; // a day off needs no entry
        if (!deployedOn(deps, p.employeeId, day)) skippedNotDeployed++;
        else if (typedKeys.has(`${p.employeeId}|${iso(day)}`)) keptTyped++;
        else data.push({ organizationId: ctx.orgId, rosterId, employeeId: p.employeeId, date: day, shiftDefinitionId: shiftId, source: "GENERATED" });
      }
    if (data.length) await tx.rosterEntry.createMany({ data });
    await logAudit(ctx, { action: "ROSTER_GENERATED", entity: "Roster", entityId: rosterId, newValue: { rotationId: rot.id, people: people.length, created: data.length, replaced: removed.count, skippedNotDeployed, keptTyped, fields: ["entries"] } }, tx);
    return { created: data.length, replaced: removed.count, skippedNotDeployed, keptTyped };
  });
}

async function checkEntryTarget(ctx: Ctx, tx: Tx, roster: { beatId: string; startDate: Date; endDate: Date }, employeeId: string, dateIso: string, shiftDefinitionId: string | null) {
  const bad = checkRosterRange(dateIso, dateIso);
  if (bad) throw new BusinessError("The date must be a date such as 2027-03-01.");
  const date = d(dateIso);
  if (date < roster.startDate || date > roster.endDate) throw new BusinessError(`The date must be between ${fmtShort(roster.startDate)} and ${fmtShort(roster.endDate)}, the dates this roster covers.`);
  const emp = await tx.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId }, select: { id: true } });
  if (!emp) throw new BusinessError("Employee not found.");
  const deps = await deploymentsAtSite(tx, ctx, roster.beatId, [employeeId], date, date);
  if (!deployedOn(deps, employeeId, date)) throw new BusinessError("That person is not deployed at this site on that date, so they cannot be rostered there. Deploy them first.");
  if (shiftDefinitionId) {
    const shift = await tx.shiftDefinition.findFirst({ where: { id: shiftDefinitionId, organizationId: ctx.orgId } });
    if (!shift) throw new BusinessError("Shift not found in your company's list.");
    if (!shift.active) throw new BusinessError(`Shift ${shift.code} is retired and cannot be used.`);
  }
  return date;
}

/** One person on one date: a shift, or (no shift) a day off set on purpose. Replaces whatever was there. */
export async function setRosterEntry(ctx: Ctx, rosterId: string, raw: { employeeId: string; date: string; shiftDefinitionId: string | null }) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    mustBeDraft(roster);
    const date = await checkEntryTarget(ctx, tx, roster, raw.employeeId, raw.date, raw.shiftDefinitionId);
    const row = await tx.rosterEntry.upsert({
      where: { rosterId_employeeId_date: { rosterId, employeeId: raw.employeeId, date } },
      create: { organizationId: ctx.orgId, rosterId, employeeId: raw.employeeId, date, shiftDefinitionId: raw.shiftDefinitionId, source: "MANUAL" },
      update: { shiftDefinitionId: raw.shiftDefinitionId, extraShiftDefinitionId: null, source: "MANUAL" },
    });
    await logAudit(ctx, { action: "ROSTER_ENTRY_SET", entity: "Roster", entityId: rosterId, newValue: { entryId: row.id, fields: ["shiftDefinitionId"] } }, tx);
    return row;
  });
}

export async function removeRosterEntry(ctx: Ctx, rosterId: string, raw: { employeeId: string; date: string }) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    mustBeDraft(roster);
    const gone = await tx.rosterEntry.deleteMany({ where: { rosterId, organizationId: ctx.orgId, employeeId: raw.employeeId, date: d(raw.date) } });
    if (!gone.count) throw new BusinessError("That entry was not found.");
    await logAudit(ctx, { action: "ROSTER_ENTRY_REMOVED", entity: "Roster", entityId: rosterId, newValue: { fields: ["entries"] } }, tx);
    return { removed: gone.count };
  });
}

// ---------- publish, take back, lock ----------

export async function publishRoster(ctx: Ctx, rosterId: string) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    if (roster.status !== "DRAFT") throw new BusinessError(`Only a draft roster can be published; this one is ${roster.status === "LOCKED" ? "locked" : "already published"}.`);
    if (!(await tx.rosterEntry.count({ where: { rosterId } }))) throw new BusinessError("An empty roster cannot be published. Add entries first.");
    const clash = await tx.roster.findFirst({
      where: { organizationId: ctx.orgId, beatId: roster.beatId, id: { not: rosterId }, status: { in: ["PUBLISHED", "LOCKED"] }, startDate: { lte: roster.endDate }, endDate: { gte: roster.startDate } },
      select: { name: true, startDate: true, endDate: true },
    });
    if (clash) throw new BusinessError(`${clash.name} (${fmtShort(clash.startDate)} to ${fmtShort(clash.endDate)}) is already published for this site and overlaps these dates. Take it back to draft or change the dates first.`);
    // warnings never stop a publish; the count is recorded so it can be seen later that the roster went out with them
    const warningCount = (await computeRosterWarnings(ctx, rosterId, tx)).length + (await computeCoverageWarnings(ctx, rosterId, tx)).length + (await computePairingWarnings(ctx, rosterId, tx)).length;
    const row = await tx.roster.update({ where: { id: rosterId }, data: { status: "PUBLISHED", publishedAt: new Date(), publishedBy: ctx.name } });
    await logAudit(ctx, { action: "ROSTER_PUBLISHED", entity: "Roster", entityId: rosterId, newValue: { warningCount, fields: ["status"] } }, tx);
    return { ...row, warningCount };
  });
}

export async function unpublishRoster(ctx: Ctx, rosterId: string) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    if (roster.status === "LOCKED") throw new BusinessError("A locked roster is frozen and cannot be taken back to draft.");
    if (roster.status !== "PUBLISHED") throw new BusinessError("Only a published roster can be taken back to draft.");
    const row = await tx.roster.update({ where: { id: rosterId }, data: { status: "DRAFT", publishedAt: null, publishedBy: null } });
    await logAudit(ctx, { action: "ROSTER_UNPUBLISHED", entity: "Roster", entityId: rosterId, newValue: { fields: ["status"] } }, tx);
    return row;
  });
}

export async function lockRoster(ctx: Ctx, rosterId: string) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    if (roster.status !== "PUBLISHED") throw new BusinessError(roster.status === "LOCKED" ? "This roster is already locked." : "Only a published roster can be locked. Publish it first.");
    const row = await tx.roster.update({ where: { id: rosterId }, data: { status: "LOCKED", lockedAt: new Date(), lockedBy: ctx.name } });
    await logAudit(ctx, { action: "ROSTER_LOCKED", entity: "Roster", entityId: rosterId, newValue: { fields: ["status"] } }, tx);
    return row;
  });
}

// ---------- Excel import ----------

/**
 * Adds the entries of a sheet (rows of employee number, date, shift code or OFF) to a draft, all or nothing: if any row is wrong, nothing is saved and every wrong row is listed.
 * A row replaces whatever was already on that person and date. Each person must be deployed at the site on that date, the date inside the roster, and the shift a real, active shift.
 */
export async function importRosterEntries(ctx: Ctx, rosterId: string, rows: RawRosterRow[]) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const roster = await ownRoster(ctx, rosterId, tx);
    mustBeDraft(roster);
    if (rows.length > 5000) throw new BusinessError("An import can have at most 5,000 rows. Split the file.");
    const { entries, errors: parseErrors } = parseRosterImportRows(rows);
    const errors: RosterImportError[] = [...parseErrors];
    const numbers = [...new Set(entries.map((e) => e.employeeNumber))];
    const emps = numbers.length ? await tx.employee.findMany({ where: { organizationId: ctx.orgId, employeeNumber: { in: numbers, mode: "insensitive" } }, select: { id: true, employeeNumber: true } }) : [];
    const byNumber = new Map(emps.map((e) => [e.employeeNumber.toUpperCase(), e.id]));
    const codes = [...new Set(entries.map((e) => e.shiftCode).filter((c): c is string => !!c))];
    const shifts = codes.length ? await tx.shiftDefinition.findMany({ where: { organizationId: ctx.orgId, code: { in: codes } } }) : [];
    const byCode = new Map(shifts.map((s) => [s.code, s]));
    const empIds = [...new Set(emps.map((e) => e.id))];
    const deps = empIds.length ? await deploymentsAtSite(tx, ctx, roster.beatId, empIds, roster.startDate, roster.endDate) : [];
    const good: Array<{ employeeId: string; date: Date; shiftDefinitionId: string | null }> = [];
    for (const e of entries) {
      const employeeId = byNumber.get(e.employeeNumber.toUpperCase());
      if (!employeeId) {
        errors.push({ row: e.row, message: `Row ${e.row}: no employee has the number ${e.employeeNumber} in your company.` });
        continue;
      }
      const date = d(e.date);
      if (date < roster.startDate || date > roster.endDate) {
        errors.push({ row: e.row, message: `Row ${e.row}: ${e.date} is outside this roster (${fmtShort(roster.startDate)} to ${fmtShort(roster.endDate)}).` });
        continue;
      }
      let shiftDefinitionId: string | null = null;
      if (e.shiftCode) {
        const s = byCode.get(e.shiftCode);
        if (!s) {
          errors.push({ row: e.row, message: `Row ${e.row}: there is no shift with the code ${e.shiftCode}. Use a code from the Shift definitions list, or OFF.` });
          continue;
        }
        if (!s.active) {
          errors.push({ row: e.row, message: `Row ${e.row}: shift ${s.code} is retired and cannot be used.` });
          continue;
        }
        shiftDefinitionId = s.id;
      }
      if (!deployedOn(deps, employeeId, date)) {
        errors.push({ row: e.row, message: `Row ${e.row}: ${e.employeeNumber} is not deployed at this site on ${e.date}.` });
        continue;
      }
      good.push({ employeeId, date, shiftDefinitionId });
    }
    errors.sort((a, b) => a.row - b.row);
    if (errors.length) return { saved: 0, errors };
    for (const g of good)
      await tx.rosterEntry.upsert({
        where: { rosterId_employeeId_date: { rosterId, employeeId: g.employeeId, date: g.date } },
        create: { organizationId: ctx.orgId, rosterId, employeeId: g.employeeId, date: g.date, shiftDefinitionId: g.shiftDefinitionId, source: "IMPORT" },
        update: { shiftDefinitionId: g.shiftDefinitionId, extraShiftDefinitionId: null, source: "IMPORT" },
      });
    await logAudit(ctx, { action: "ROSTER_IMPORTED", entity: "Roster", entityId: rosterId, newValue: { rows: good.length, fields: ["entries"] } }, tx);
    return { saved: good.length, errors };
  });
}

/** The people deployed at the roster's site on at least one day of its dates: who can be put on it. */
export async function listRosterPeople(ctx: Ctx, rosterId: string) {
  assertCan(ctx, "operations.view");
  const roster = await ownRoster(ctx, rosterId);
  const deps = await db.deployment.findMany({
    where: { organizationId: ctx.orgId, beatId: roster.beatId, replacedByDeploymentId: null, startDate: { lte: roster.endDate }, OR: [{ endDate: null }, { endDate: { gte: roster.startDate } }] },
    select: { employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } } },
  });
  const byId = new Map(deps.map((x) => [x.employee.id, x.employee]));
  return [...byId.values()].sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber));
}
