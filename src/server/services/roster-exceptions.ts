import type { Prisma, RosterExceptionStatus } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { buildRequest, cellKey, EXCEPTION_KIND_LABEL, MAX_REASON, planException, validateExceptionShape, type CellChange, type ExceptionKind, type ExceptionRequest, type PlanCell, type PlanShift } from "@/lib/roster-exceptions";
import { fullName } from "@/lib/utils";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { deployedOn, deploymentsAtSite } from "./rosters";
import { computeRosterWarnings } from "./roster-checks";
import { computeCoverageWarnings } from "./roster-requirements";
import { computePairingWarnings } from "./roster-pairing";

/**
 * Roster exceptions (D3 follow-on): a swap, cover or 24-hour double is asked for by one person and decided by someone else. Only an approval changes the roster
 * PLAN, in one step, and never anything about pay: a roster is a plan, pay follows attendance. Behind a per-company switch that is OFF until an administrator
 * turns it on. Asking needs the right to manage operations; deciding needs the right to approve attendance, and the person who asked, or a person the exception is
 * about, can never decide it (the database refuses it too). Every query is for the caller's company only. Audit entries carry ids and the NAMES of fields, never
 * reasons or people's details. The approver is shown the warnings the change would add, and what they saw is recorded as counts.
 */
const TX = { timeout: 30000, maxWait: 10000 };

async function switchedOn(ctx: Ctx, tx: Tx = db) {
  const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { rosterExceptionsEnabled: true } });
  return Boolean(org?.rosterExceptionsEnabled);
}
async function requireOn(ctx: Ctx, tx: Tx) {
  if (!(await switchedOn(ctx, tx))) throw new BusinessError("Roster exceptions are not switched on for your company. An administrator can switch them on.");
}

export async function getRosterExceptionsSetting(ctx: Ctx) {
  assertCan(ctx, "operations.view");
  return { enabled: await switchedOn(ctx) };
}

/** Switches roster exceptions on or off for the company (administrators with the settings right). Requests already made are kept either way. */
export async function setRosterExceptionsEnabled(ctx: Ctx, enabled: boolean) {
  assertCan(ctx, "settings.manage");
  return db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: ctx.orgId }, data: { rosterExceptionsEnabled: enabled } });
    await logAudit(ctx, { action: "ROSTER_EXCEPTIONS_SWITCHED", entity: "Organization", entityId: ctx.orgId, newValue: { enabled, fields: ["rosterExceptionsEnabled"] } }, tx);
    return { enabled };
  });
}

async function ownRoster(ctx: Ctx, rosterId: string, tx: Tx) {
  const r = await tx.roster.findFirst({ where: { id: rosterId, organizationId: ctx.orgId } });
  if (!r) throw new BusinessError("Roster not found.");
  return r;
}
const notLocked = (r: { status: string }) => {
  if (r.status === "LOCKED") throw new BusinessError("A locked roster is frozen, so exceptions cannot be made on it. Record what happened in attendance instead.");
};

/** The roster's plan as the pure rules read it, and how to call each person (their employee number). */
async function loadPlan(ctx: Ctx, tx: Tx, rosterId: string, people: string[]) {
  const [entries, shifts, emps] = await Promise.all([
    tx.rosterEntry.findMany({ where: { rosterId, organizationId: ctx.orgId }, select: { employeeId: true, date: true, shiftDefinitionId: true, extraShiftDefinitionId: true } }),
    tx.shiftDefinition.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, code: true, active: true, startMinute: true, endMinute: true } }),
    tx.employee.findMany({ where: { organizationId: ctx.orgId, id: { in: people } }, select: { id: true, employeeNumber: true } }),
  ]);
  const cells = new Map<string, PlanCell>(entries.map((e) => [cellKey(e.employeeId, iso(e.date)), { shiftDefinitionId: e.shiftDefinitionId, extraShiftDefinitionId: e.extraShiftDefinitionId }]));
  const shiftMap = new Map<string, PlanShift>(shifts.map((s) => [s.id, s]));
  return { cells, shifts: shiftMap, names: new Map(emps.map((e) => [e.id, e.employeeNumber])), found: new Set(emps.map((e) => e.id)) };
}

/** Everyone who gains a shift must be deployed at the roster's site that day, as for any roster entry. */
async function assertPlaceable(ctx: Ctx, tx: Tx, roster: { beatId: string }, changes: CellChange[], cells: ReadonlyMap<string, PlanCell>, names: ReadonlyMap<string, string>) {
  const gaining = changes.filter((c) => c.shiftDefinitionId && cells.get(cellKey(c.employeeId, c.date))?.shiftDefinitionId !== c.shiftDefinitionId);
  if (!gaining.length) return;
  const dates = gaining.map((c) => d(c.date));
  const deps = await deploymentsAtSite(tx, ctx, roster.beatId, [...new Set(gaining.map((c) => c.employeeId))], new Date(Math.min(...dates.map((x) => x.getTime()))), new Date(Math.max(...dates.map((x) => x.getTime()))));
  for (const c of gaining) {
    if (!deployedOn(deps, c.employeeId, d(c.date))) throw new BusinessError(`${names.get(c.employeeId) ?? "That person"} is not deployed at this site on ${c.date}, so they cannot be rostered there. Deploy them first.`);
  }
}

/** Counts of the warnings on the roster, by kind (never names), for the approver to see before and after. */
export async function warningCounts(ctx: Ctx, rosterId: string, tx: Tx) {
  const [people, coverage, pairing] = await Promise.all([computeRosterWarnings(ctx, rosterId, tx), computeCoverageWarnings(ctx, rosterId, tx), computePairingWarnings(ctx, rosterId, tx)]);
  const c = { hours: people.filter((w) => w.kind === "WEEKLY_HOURS").length, rest: people.filter((w) => w.kind === "MIN_REST").length, leave: people.filter((w) => w.kind === "LEAVE").length, coverage: coverage.length, pairing: pairing.length };
  return { ...c, total: c.hours + c.rest + c.leave + c.coverage + c.pairing };
}
export type WarningCounts = Awaited<ReturnType<typeof warningCounts>>;

type Row = Prisma.RosterExceptionGetPayload<object>;
const requestOf = (r: Row): ExceptionRequest => ({ kind: r.kind, employeeId: r.employeeId, date: iso(r.date), otherEmployeeId: r.otherEmployeeId, otherDate: r.otherDate ? iso(r.otherDate) : null, shiftDefinitionId: r.shiftDefinitionId, otherShiftDefinitionId: r.otherShiftDefinitionId });

/** Works out the change against the plan as it is now and writes it. Refuses (and writes nothing) when the plan no longer allows it. */
async function applyException(ctx: Ctx, tx: Tx, ex: Row) {
  const roster = await ownRoster(ctx, ex.rosterId, tx);
  notLocked(roster);
  const people = [ex.employeeId, ...(ex.otherEmployeeId ? [ex.otherEmployeeId] : [])];
  const plan = await loadPlan(ctx, tx, ex.rosterId, people);
  const out = planException(requestOf(ex), plan.cells, plan.shifts, plan.names);
  if (!out.ok) throw new BusinessError(out.reason);
  await assertPlaceable(ctx, tx, roster, out.changes, plan.cells, plan.names);
  for (const c of out.changes) {
    const date = d(c.date);
    await tx.rosterEntry.upsert({
      where: { rosterId_employeeId_date: { rosterId: ex.rosterId, employeeId: c.employeeId, date } },
      create: { organizationId: ctx.orgId, rosterId: ex.rosterId, employeeId: c.employeeId, date, shiftDefinitionId: c.shiftDefinitionId, extraShiftDefinitionId: c.extraShiftDefinitionId, source: "MANUAL" },
      update: { shiftDefinitionId: c.shiftDefinitionId, extraShiftDefinitionId: c.extraShiftDefinitionId, source: "MANUAL" },
    });
  }
  return out.changes.length;
}

export interface RawException {
  kind: string;
  employeeId: string;
  date: string;
  otherEmployeeId: string | null;
  otherDate: string | null;
  /** DOUBLE only: the second shift */
  extraShiftDefinitionId: string | null;
  reason: string;
}

/** Asks for an exception on a roster that is a draft or published. Nothing about the roster changes until someone else approves. */
export async function requestException(ctx: Ctx, rosterId: string, raw: RawException) {
  assertCan(ctx, "operations.manage");
  const bad = validateExceptionShape(raw);
  if (bad) throw new BusinessError(bad);
  const kind = raw.kind as ExceptionKind;
  return db.$transaction(async (tx) => {
    await requireOn(ctx, tx);
    const roster = await ownRoster(ctx, rosterId, tx);
    notLocked(roster);
    for (const day of [raw.date, raw.otherDate]) {
      if (day && (d(day) < roster.startDate || d(day) > roster.endDate)) throw new BusinessError(`Each date must be one the roster covers, ${iso(roster.startDate)} to ${iso(roster.endDate)}.`);
    }
    const people = [raw.employeeId, ...(raw.otherEmployeeId ? [raw.otherEmployeeId] : [])];
    const plan = await loadPlan(ctx, tx, rosterId, people);
    if (people.some((p) => !plan.found.has(p))) throw new BusinessError("Employee not found.");
    const built = buildRequest({ kind, employeeId: raw.employeeId, date: raw.date, otherEmployeeId: raw.otherEmployeeId, otherDate: kind === "SWAP" ? raw.otherDate : null, extraShiftDefinitionId: raw.extraShiftDefinitionId }, plan.cells);
    if (!built.ok) throw new BusinessError(built.reason);
    const out = planException(built.request, plan.cells, plan.shifts, plan.names);
    if (!out.ok) throw new BusinessError(out.reason);
    await assertPlaceable(ctx, tx, roster, out.changes, plan.cells, plan.names);
    const r = built.request;
    const row = await tx.rosterException.create({
      data: {
        organizationId: ctx.orgId,
        rosterId,
        kind,
        employeeId: r.employeeId,
        date: d(r.date),
        otherEmployeeId: r.otherEmployeeId,
        otherDate: r.otherDate ? d(r.otherDate) : null,
        shiftDefinitionId: r.shiftDefinitionId,
        otherShiftDefinitionId: r.otherShiftDefinitionId,
        reason: raw.reason.trim(),
        requestedBy: ctx.name,
        requestedByUserId: ctx.userId,
      },
    });
    await logAudit(ctx, { action: "ROSTER_EXCEPTION_REQUESTED", entity: "RosterException", entityId: row.id, newValue: { rosterId, kind, fields: ["people", "dates", "shifts", "reason"] } }, tx);
    return { id: row.id };
  }, TX);
}

/** Withdraws a request that has not been decided. Whoever manages operations may cancel; it changes nothing on the roster. */
export async function cancelException(ctx: Ctx, id: string) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const row = await tx.rosterException.findFirst({ where: { id, organizationId: ctx.orgId } });
    if (!row) throw new BusinessError("Exception not found.");
    if (row.status !== "REQUESTED") throw new BusinessError("Only a request that has not been decided can be cancelled.");
    const done = await tx.rosterException.updateMany({ where: { id, status: "REQUESTED" }, data: { status: "CANCELLED", decidedAt: new Date(), decidedBy: ctx.name, decidedByUserId: ctx.userId } });
    if (!done.count) throw new BusinessError("Someone else has just decided this request.");
    await logAudit(ctx, { action: "ROSTER_EXCEPTION_CANCELLED", entity: "RosterException", entityId: id, newValue: { fields: ["status"] } }, tx);
    return { id };
  });
}

class Rollback extends Error {
  constructor(readonly value: unknown) {
    super("rollback");
  }
}

/**
 * What the roster's warnings would be before and after approving, worked out for real and then rolled back so nothing is kept. For those who can approve.
 * `ok: false` says why the request can no longer be applied (the plan has changed, a shift is retired, a person is no longer deployed there).
 */
export async function previewException(ctx: Ctx, id: string): Promise<{ ok: true; before: WarningCounts; after: WarningCounts } | { ok: false; reason: string }> {
  assertCan(ctx, "attendance.approve");
  try {
    await db.$transaction(async (tx) => {
      const row = await tx.rosterException.findFirst({ where: { id, organizationId: ctx.orgId } });
      if (!row) throw new BusinessError("Exception not found.");
      if (row.status !== "REQUESTED") throw new BusinessError("This request has already been decided or cancelled.");
      const before = await warningCounts(ctx, row.rosterId, tx);
      await applyException(ctx, tx, row);
      throw new Rollback({ ok: true, before, after: await warningCounts(ctx, row.rosterId, tx) });
    }, TX);
  } catch (e) {
    if (e instanceof Rollback) return e.value as { ok: true; before: WarningCounts; after: WarningCounts };
    if (e instanceof BusinessError) return { ok: false, reason: e.message };
    throw e;
  }
  throw new BusinessError("Something went wrong."); // unreachable: the transaction always ends in a rollback
}

/**
 * Approves or rejects a request. Never the person who asked for it, and never a person it is about. Approving works out the change against the plan as it is now,
 * applies it in one step, and records the warnings before and after as counts. Rejecting needs a reason and changes nothing on the roster.
 */
export async function decideException(ctx: Ctx, id: string, decision: "APPROVE" | "REJECT", note?: string) {
  assertCan(ctx, "attendance.approve");
  const why = (note ?? "").trim();
  if (why.length > MAX_REASON) throw new BusinessError(`A note can be at most ${MAX_REASON} characters.`);
  if (decision === "REJECT" && !why) throw new BusinessError("Give a reason for rejecting this request.");
  return db.$transaction(async (tx) => {
    await requireOn(ctx, tx);
    const row = await tx.rosterException.findFirst({ where: { id, organizationId: ctx.orgId } });
    if (!row) throw new BusinessError("Exception not found.");
    if (row.status !== "REQUESTED") throw new BusinessError("This request has already been decided or cancelled.");
    if (row.requestedByUserId === ctx.userId) throw new BusinessError("The person who asked for an exception cannot decide it. Someone else must approve or reject it.");
    if (ctx.employeeId && (ctx.employeeId === row.employeeId || ctx.employeeId === row.otherEmployeeId)) throw new BusinessError("You are one of the people this exception is about, so you cannot decide it.");
    let warningsSeen: Prisma.InputJsonValue | undefined;
    let changed = 0;
    if (decision === "APPROVE") {
      const before = await warningCounts(ctx, row.rosterId, tx);
      changed = await applyException(ctx, tx, row);
      warningsSeen = { before, after: await warningCounts(ctx, row.rosterId, tx) };
    }
    const status: RosterExceptionStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
    const done = await tx.rosterException.updateMany({ where: { id, status: "REQUESTED" }, data: { status, decidedAt: new Date(), decidedBy: ctx.name, decidedByUserId: ctx.userId, decisionNote: why || null, ...(warningsSeen ? { warningsSeen } : {}) } });
    if (!done.count) throw new BusinessError("Someone else has just decided this request.");
    await logAudit(ctx, { action: decision === "APPROVE" ? "ROSTER_EXCEPTION_APPROVED" : "ROSTER_EXCEPTION_REJECTED", entity: "RosterException", entityId: id, newValue: { rosterId: row.rosterId, ...(decision === "APPROVE" ? { entries: changed } : {}), fields: ["status", "decisionNote"] } }, tx);
    return { id, status };
  }, TX);
}

export interface ExceptionListRow {
  id: string;
  rosterId: string;
  rosterName: string;
  kind: ExceptionKind;
  kindLabel: string;
  status: RosterExceptionStatus;
  person: string;
  date: string;
  otherPerson: string | null;
  otherDate: string | null;
  shiftCode: string;
  otherShiftCode: string | null;
  reason: string;
  requestedBy: string;
  requestedAt: Date;
  requestedByUserId: string;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  warningsSeen: { before: WarningCounts; after: WarningCounts } | null;
  /** The people the request is about (employee ids), so a screen can tell the person who may not decide it */
  involved: string[];
}

/** Requests of the company, waiting ones first then the most recent decided ones. Anyone who sees operations can read. */
export async function listExceptions(ctx: Ctx, f: { rosterId?: string; limit?: number } = {}): Promise<ExceptionListRow[]> {
  assertCan(ctx, "operations.view");
  const rows = await db.rosterException.findMany({
    where: { organizationId: ctx.orgId, ...(f.rosterId ? { rosterId: f.rosterId } : {}) },
    include: {
      roster: { select: { name: true } },
      employee: { select: { employeeNumber: true, firstName: true, middleName: true, lastName: true } },
      otherEmployee: { select: { employeeNumber: true, firstName: true, middleName: true, lastName: true } },
      shiftDefinition: { select: { code: true } },
      otherShiftDefinition: { select: { code: true } },
    },
    orderBy: [{ requestedAt: "desc" }],
    take: Math.min(Math.max(f.limit ?? 200, 1), 500),
  });
  const say = (e: { employeeNumber: string; firstName: string; middleName: string | null; lastName: string }) => `${e.employeeNumber} ${fullName(e)}`;
  const mapped = rows.map((r) => ({
    id: r.id,
    rosterId: r.rosterId,
    rosterName: r.roster.name,
    kind: r.kind,
    kindLabel: EXCEPTION_KIND_LABEL[r.kind],
    status: r.status,
    person: say(r.employee),
    date: iso(r.date),
    otherPerson: r.otherEmployee ? say(r.otherEmployee) : null,
    otherDate: r.otherDate ? iso(r.otherDate) : null,
    shiftCode: r.shiftDefinition.code,
    otherShiftCode: r.otherShiftDefinition?.code ?? null,
    reason: r.reason,
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt,
    requestedByUserId: r.requestedByUserId,
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    warningsSeen: (r.warningsSeen as { before: WarningCounts; after: WarningCounts } | null) ?? null,
    involved: [r.employeeId, ...(r.otherEmployeeId ? [r.otherEmployeeId] : [])],
  }));
  return [...mapped.filter((r) => r.status === "REQUESTED"), ...mapped.filter((r) => r.status !== "REQUESTED")];
}
