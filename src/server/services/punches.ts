import { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { watDate } from "@/lib/payroll/hourly";
import { parseWatLocal } from "@/lib/payroll/time-entry";
import { checkPunchTime, clockSkewed, effectiveOnly, MAX_REASON, MAX_SHIFT_HOURS, punchDate, scheduleWindow, summariseDay, validatePunchShape, type PunchKind, type PunchSource, type ScheduleWindow } from "@/lib/punches";
import { fullName } from "@/lib/utils";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { deployedOn, deploymentsAtSite } from "./rosters";

/**
 * Punch times (D4, slice 1): when a person arrived at and left a site. A supervisor or a shared device at the site enters the times; the person never punches on their own phone,
 * and no location is recorded. DISPLAY ONLY: nothing here changes hours, attendance days, a deployment or any pay. Late and early are worked out against the rostered shift when read.
 * Behind a per-company switch that is OFF until an administrator turns it on. Whoever records attendance records a punch; whoever approves attendance corrects one, never the person
 * who recorded it and never the person it is about. A correction is a new row; the original stays. Every query is for the caller's company only. Audit entries carry ids and
 * names of fields, never times, reasons or people's details.
 */
const MAX_DAYS = 31;
const MAX_ROWS = 500;

async function switchedOn(ctx: Ctx, tx: Tx = db) {
  const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { punchTimesEnabled: true } });
  return Boolean(org?.punchTimesEnabled);
}
async function requireOn(ctx: Ctx, tx: Tx) {
  if (!(await switchedOn(ctx, tx))) throw new BusinessError("Punch times are not switched on for your company. An administrator can switch them on.");
}

export async function getPunchSetting(ctx: Ctx) {
  assertCan(ctx, "operations.view");
  return { enabled: await switchedOn(ctx) };
}

/** Switches punch times on or off for the company (administrators with the settings right). Punches already recorded are kept either way. */
export async function setPunchTimesEnabled(ctx: Ctx, enabled: boolean) {
  assertCan(ctx, "settings.manage");
  return db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: ctx.orgId }, data: { punchTimesEnabled: enabled } });
    await logAudit(ctx, { action: "PUNCH_TIMES_SWITCHED", entity: "Organization", entityId: ctx.orgId, newValue: { enabled, fields: ["punchTimesEnabled"] } }, tx);
    return { enabled };
  });
}

type PunchRow = Prisma.AttendancePunchGetPayload<object>;
const key = (employeeId: string, date: string) => `${employeeId}|${date}`;

/** The employee's punches around a date (the day before to the day after, since a night shift ends on the next calendar day), the ones that still count. */
async function nearbyEffective(ctx: Ctx, tx: Tx, employeeId: string, date: string) {
  const day = d(date);
  const from = new Date(day.getTime() - 86_400_000);
  const to = new Date(day.getTime() + 86_400_000);
  const rows = await tx.attendancePunch.findMany({ where: { organizationId: ctx.orgId, employeeId, localDate: { gte: from, lte: to } }, orderBy: { punchedAt: "asc" } });
  return effectiveOnly(rows);
}

async function assertDeployed(ctx: Ctx, tx: Tx, beatId: string, employeeId: string, date: string) {
  const deps = await deploymentsAtSite(tx, ctx, beatId, [employeeId], d(date), d(date));
  if (!deployedOn(deps, employeeId, d(date))) throw new BusinessError(`That person is not deployed at this site on ${date}, so no time can be recorded for them there.`);
}

export interface RawPunchInput {
  kind: string;
  employeeId: string;
  beatId: string;
  /** Nigerian clock time, YYYY-MM-DDTHH:mm */
  punchedAt: string;
  source: string;
  /** The recording device's clock, ISO 8601, if it says. */
  deviceAt: string | null;
}

/** Records that a person arrived at or left a site. Allowed only while the switch is on, for a person deployed at the site, and never for the recorder themself. */
export async function recordPunch(ctx: Ctx, raw: RawPunchInput) {
  assertCan(ctx, "attendance.record");
  const bad = validatePunchShape({ ...raw, reason: null });
  if (bad) throw new BusinessError(bad);
  let deviceAt: Date | null = null;
  if (raw.deviceAt) {
    deviceAt = new Date(raw.deviceAt);
    if (Number.isNaN(deviceAt.getTime())) throw new BusinessError("The device time is not valid.");
  }
  const kind = raw.kind as PunchKind;
  return db.$transaction(async (tx) => {
    await requireOn(ctx, tx);
    const [beat, emp] = await Promise.all([
      tx.beat.findFirst({ where: { id: raw.beatId, organizationId: ctx.orgId }, select: { id: true } }),
      tx.employee.findFirst({ where: { id: raw.employeeId, organizationId: ctx.orgId }, select: { id: true } }),
    ]);
    if (!beat) throw new BusinessError("Site not found.");
    if (!emp) throw new BusinessError("Employee not found.");
    if (ctx.employeeId && ctx.employeeId === emp.id) throw new BusinessError("You cannot record your own punch times. Someone else must.");
    const serverAt = new Date();
    const punchedAt = parseWatLocal(raw.punchedAt);
    const timeProblem = checkPunchTime(punchedAt, serverAt);
    if (timeProblem) throw new BusinessError(timeProblem);
    const around = await nearbyEffective(ctx, tx, emp.id, watDate(punchedAt));
    // a leaving time closes the latest arrival before it that has not been closed yet
    const openIn = kind === "OUT" ? [...around].reverse().find((p) => p.kind === "IN" && p.punchedAt < punchedAt && !around.some((o) => o.kind === "OUT" && o.localDate.getTime() === p.localDate.getTime() && o.punchedAt > p.punchedAt)) ?? null : null;
    if (openIn && openIn.beatId !== beat.id) throw new BusinessError("This person arrived at a different site, so they cannot be recorded as leaving this one.");
    const localDate = punchDate(kind, punchedAt, openIn ? { punchedAt: openIn.punchedAt, localDate: iso(openIn.localDate) } : null);
    if (around.some((p) => p.kind === kind && p.punchedAt.getTime() === punchedAt.getTime())) throw new BusinessError("That time has already been recorded for this person.");
    await assertDeployed(ctx, tx, beat.id, emp.id, localDate);
    const row = await tx.attendancePunch.create({
      data: {
        organizationId: ctx.orgId,
        employeeId: emp.id,
        beatId: beat.id,
        kind,
        punchedAt,
        localDate: d(localDate),
        serverAt,
        deviceAt,
        clockSkewed: clockSkewed(deviceAt, serverAt),
        source: raw.source as PunchSource,
        recordedBy: ctx.name,
        recordedByUserId: ctx.userId,
      },
    });
    await logAudit(ctx, { action: "PUNCH_RECORDED", entity: "AttendancePunch", entityId: row.id, newValue: { employeeId: emp.id, beatId: beat.id, kind, clockSkewed: row.clockSkewed, fields: ["punchedAt", "source"] } }, tx);
    return { id: row.id, clockSkewed: row.clockSkewed, localDate };
  });
}

/**
 * Corrects a punch: a NEW row replaces it (the original stays for the record), with a reason. Done by someone who may approve attendance, never the person who recorded
 * the punch being replaced and never the person it is about. The punch keeps its kind, person and site, and cannot move to another day if its pair is on the first.
 */
export async function correctPunch(ctx: Ctx, punchId: string, raw: { punchedAt: string; reason: string }) {
  assertCan(ctx, "attendance.approve");
  const reason = (raw.reason ?? "").trim();
  if (!reason) throw new BusinessError("Give the reason for the correction.");
  if (reason.length > MAX_REASON) throw new BusinessError(`A reason can be at most ${MAX_REASON} characters.`);
  const shape = validatePunchShape({ kind: "IN", employeeId: "x", beatId: "x", punchedAt: raw.punchedAt, source: "SUPERVISOR", reason: null });
  if (shape) throw new BusinessError(shape);
  return db.$transaction(async (tx) => {
    await requireOn(ctx, tx);
    const row = await tx.attendancePunch.findFirst({ where: { id: punchId, organizationId: ctx.orgId }, include: { replacedBy: { select: { id: true } } } });
    if (!row) throw new BusinessError("Punch not found.");
    if (row.replacedBy) throw new BusinessError("This punch has already been corrected. Correct the latest one.");
    if (row.recordedByUserId === ctx.userId) throw new BusinessError("You recorded this punch, so someone else must correct it.");
    if (ctx.employeeId && ctx.employeeId === row.employeeId) throw new BusinessError("This punch is about you, so you cannot correct it.");
    const serverAt = new Date();
    const punchedAt = parseWatLocal(raw.punchedAt);
    const timeProblem = checkPunchTime(punchedAt, serverAt);
    if (timeProblem) throw new BusinessError(timeProblem);
    const around = (await nearbyEffective(ctx, tx, row.employeeId, iso(row.localDate))).filter((p) => p.id !== row.id);
    const sameDay = around.filter((p) => p.localDate.getTime() === row.localDate.getTime() && p.beatId === row.beatId);
    let localDate = iso(row.localDate);
    if (row.kind === "OUT") {
      const arrival = [...sameDay].reverse().find((p) => p.kind === "IN");
      if (arrival) {
        const gap = punchedAt.getTime() - arrival.punchedAt.getTime();
        if (gap <= 0) throw new BusinessError("A leaving time must be after the arrival time.");
        if (gap > MAX_SHIFT_HOURS * 3_600_000) throw new BusinessError(`A shift cannot be longer than ${MAX_SHIFT_HOURS} hours.`);
      } else localDate = watDate(punchedAt);
    } else {
      const leaving = sameDay.find((p) => p.kind === "OUT");
      const newDate = watDate(punchedAt);
      if (leaving) {
        if (newDate !== localDate) throw new BusinessError("This arrival is paired with a leaving time on its day, so it cannot be moved to another day. Correct the leaving time as well, or record afresh.");
        if (punchedAt.getTime() >= leaving.punchedAt.getTime()) throw new BusinessError("An arrival time must be before the leaving time.");
      } else localDate = newDate;
    }
    if (around.some((p) => p.kind === row.kind && p.punchedAt.getTime() === punchedAt.getTime())) throw new BusinessError("That time has already been recorded for this person.");
    if (localDate !== iso(row.localDate)) await assertDeployed(ctx, tx, row.beatId, row.employeeId, localDate);
    let created;
    try {
      created = await tx.attendancePunch.create({
        data: { organizationId: ctx.orgId, employeeId: row.employeeId, beatId: row.beatId, kind: row.kind, punchedAt, localDate: d(localDate), serverAt, source: "SUPERVISOR", recordedBy: ctx.name, recordedByUserId: ctx.userId, supersedesId: row.id, reason },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new BusinessError("Someone else has just corrected this punch.");
      throw e;
    }
    await logAudit(ctx, { action: "PUNCH_CORRECTED", entity: "AttendancePunch", entityId: created.id, newValue: { supersedesId: row.id, employeeId: row.employeeId, beatId: row.beatId, fields: ["punchedAt", "reason"] } }, tx);
    return { id: created.id };
  });
}

export interface ReportPunch {
  id: string;
  at: Date;
  skewed: boolean;
  corrected: boolean;
  source: PunchSource;
}
export interface PunchReportRow {
  key: string;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  date: string;
  shiftCodes: string[];
  inPunch: ReportPunch | null;
  outPunch: ReportPunch | null;
  lateMinutes: number | null;
  earlyMinutes: number | null;
  missingIn: boolean;
  missingOut: boolean;
  skewed: boolean;
  /** Punched, but the person is not on a published or locked roster for this site that day. */
  notRostered: boolean;
}

/**
 * Each person's punches against the rostered shift, for one site over up to 31 days: first arrival, last leaving, minutes late and early, what is missing, clock skew.
 * The rostered shift comes from published or locked rosters of the site. Days still to come are left out unless someone has punched.
 */
export async function punchReport(ctx: Ctx, f: { from: string; to: string; beatId: string }) {
  assertCan(ctx, "operations.view");
  const from = d(f.from);
  const to = d(f.to);
  if (to < from) throw new BusinessError("The end date is before the start date.");
  if ((to.getTime() - from.getTime()) / 86_400_000 + 1 > MAX_DAYS) throw new BusinessError(`Choose at most ${MAX_DAYS} days.`);
  const beat = await db.beat.findFirst({ where: { id: f.beatId, organizationId: ctx.orgId }, select: { id: true, name: true } });
  if (!beat) throw new BusinessError("Site not found.");
  const [punches, entries] = await Promise.all([
    db.attendancePunch.findMany({
      where: { organizationId: ctx.orgId, beatId: beat.id, localDate: { gte: from, lte: to } },
      include: { employee: { select: { employeeNumber: true, firstName: true, middleName: true, lastName: true } } },
      orderBy: { punchedAt: "asc" },
    }),
    db.rosterEntry.findMany({
      where: { organizationId: ctx.orgId, date: { gte: from, lte: to }, shiftDefinitionId: { not: null }, roster: { beatId: beat.id, status: { in: ["PUBLISHED", "LOCKED"] } } },
      include: { shiftDefinition: { select: { code: true, startMinute: true, endMinute: true } }, extraShiftDefinition: { select: { code: true, startMinute: true, endMinute: true } }, employee: { select: { employeeNumber: true, firstName: true, middleName: true, lastName: true } } },
    }),
  ]);
  const today = watDate(new Date());
  const live = effectiveOnly(punches);
  const people = new Map<string, { employeeNumber: string; employeeName: string }>();
  const windows = new Map<string, { window: ScheduleWindow | null; codes: string[] }>();
  for (const e of entries) {
    const shifts = [e.shiftDefinition, e.extraShiftDefinition].filter((s): s is NonNullable<typeof s> => Boolean(s));
    windows.set(key(e.employeeId, iso(e.date)), { window: scheduleWindow(shifts), codes: shifts.map((s) => s.code) });
    people.set(e.employeeId, { employeeNumber: e.employee.employeeNumber, employeeName: fullName(e.employee) });
  }
  const byDay = new Map<string, typeof live>();
  for (const p of live) {
    byDay.set(key(p.employeeId, iso(p.localDate)), [...(byDay.get(key(p.employeeId, iso(p.localDate))) ?? []), p]);
    people.set(p.employeeId, { employeeNumber: p.employee.employeeNumber, employeeName: fullName(p.employee) });
  }
  const keys = new Set<string>([...byDay.keys(), ...[...windows.keys()].filter((k) => k.split("|")[1] <= today)]);
  const toPunch = (p: PunchRow | undefined): ReportPunch | null => (p ? { id: p.id, at: p.punchedAt, skewed: p.clockSkewed, corrected: Boolean(p.supersedesId), source: p.source } : null);
  const rows: PunchReportRow[] = [...keys].map((k) => {
    const [employeeId, date] = k.split("|");
    const mine = byDay.get(k) ?? [];
    const w = windows.get(k) ?? null;
    const sum = summariseDay(date, mine.map((p) => ({ kind: p.kind, punchedAt: p.punchedAt, skewed: p.clockSkewed })), w?.window ?? null);
    const firstIn = mine.filter((p) => p.kind === "IN").sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime())[0];
    const lastOut = mine.filter((p) => p.kind === "OUT").sort((a, b) => b.punchedAt.getTime() - a.punchedAt.getTime())[0];
    const who = people.get(employeeId) ?? { employeeNumber: "", employeeName: "" };
    return { key: k, employeeId, ...who, date, shiftCodes: w?.codes ?? [], inPunch: toPunch(firstIn), outPunch: toPunch(lastOut), lateMinutes: sum.lateMinutes, earlyMinutes: sum.earlyMinutes, missingIn: sum.missingIn, missingOut: sum.missingOut, skewed: sum.skewed, notRostered: mine.length > 0 && !w };
  });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeNumber.localeCompare(b.employeeNumber));
  return { beatName: beat.name, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
}

