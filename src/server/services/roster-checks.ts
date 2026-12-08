import type { Ctx } from "@/lib/auth/context";
import { addDays, iso } from "@/lib/dates";
import { checkClientRule, checkRosterEntries, type CheckEntry, type ClientRule, type RosterWarning } from "@/lib/roster-checks";
import { mondayOf } from "@/lib/rosters";
import { fullName } from "@/lib/utils";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { computeCoverageWarnings } from "./roster-requirements";
import { computePairingWarnings } from "./roster-pairing";

/**
 * Warnings on rosters (D3, slice 3a) and the client's own settings for them. Worked out when asked, from the rosters as they are: nothing is stored, nothing is blocked
 * and nothing is paid. Anyone who can see operations can read; whoever manages operations sets a client's limits. Every query is for the caller's company only.
 * The audit entry for a setting carries the client's id and the two limits (operational settings, not personal data).
 */
export interface RosterWarningRow extends RosterWarning {
  employeeNumber: string;
  employeeName: string;
}

export async function listClientRosterRules(ctx: Ctx) {
  assertCan(ctx, "operations.view");
  const clients = await db.client.findMany({ where: { organizationId: ctx.orgId }, include: { rosterRule: true }, orderBy: { name: "asc" } });
  return clients.map((c) => ({ clientId: c.id, clientName: c.name, weeklyHoursCap: c.rosterRule?.weeklyHoursCap ?? null, minRestHours: c.rosterRule?.minRestHours ?? null }));
}

/** Blank (null) means the default. Replaces both limits for the client. */
export async function setClientRosterRule(ctx: Ctx, raw: { clientId: string; weeklyHoursCap: number | null; minRestHours: number | null }) {
  assertCan(ctx, "operations.manage");
  const rule: ClientRule = { weeklyHoursCap: raw.weeklyHoursCap, minRestHours: raw.minRestHours };
  const bad = checkClientRule(rule);
  if (bad) throw new BusinessError(bad);
  return db.$transaction(async (tx) => {
    const client = await tx.client.findFirst({ where: { id: raw.clientId, organizationId: ctx.orgId }, select: { id: true } });
    if (!client) throw new BusinessError("Client not found.");
    const row = await tx.clientRosterRule.upsert({
      where: { clientId: client.id },
      create: { organizationId: ctx.orgId, clientId: client.id, ...rule, updatedBy: ctx.name },
      update: { ...rule, updatedBy: ctx.name },
    });
    await logAudit(ctx, { action: "CLIENT_ROSTER_RULE_SET", entity: "Client", entityId: client.id, newValue: { ...rule, fields: ["weeklyHoursCap", "minRestHours"] } }, tx);
    return row;
  });
}

/**
 * The warnings that involve this roster's entries. A person's week and rest are judged over EVERY roster they are on (drafts, published and locked, every site and client),
 * so a warning can name another roster too. Without an entry on this roster there is nothing to warn about.
 */
export async function computeRosterWarnings(ctx: Ctx, rosterId: string, tx: Tx = db): Promise<RosterWarningRow[]> {
  const roster = await tx.roster.findFirst({ where: { id: rosterId, organizationId: ctx.orgId } });
  if (!roster) throw new BusinessError("Roster not found.");
  const mine = await tx.rosterEntry.findMany({ where: { rosterId, organizationId: ctx.orgId }, select: { employeeId: true } });
  const people = [...new Set(mine.map((m) => m.employeeId))];
  if (!people.length) return [];
  // whole Monday-to-Sunday weeks, and a day either side so rest across the edge is seen
  const from = addDays(mondayOf(roster.startDate), -1);
  const to = addDays(mondayOf(roster.endDate), 7);
  const [rows, ruleRows, leaveRows, emps] = await Promise.all([
    tx.rosterEntry.findMany({
      where: { organizationId: ctx.orgId, employeeId: { in: people }, date: { gte: from, lte: to } },
      include: { shiftDefinition: { select: { code: true, startMinute: true, endMinute: true, unpaidBreakMinutes: true } }, extraShiftDefinition: { select: { code: true, startMinute: true, endMinute: true, unpaidBreakMinutes: true } }, roster: { select: { beat: { select: { clientId: true } } } } },
    }),
    tx.clientRosterRule.findMany({ where: { organizationId: ctx.orgId } }),
    tx.leaveRequest.findMany({ where: { organizationId: ctx.orgId, employeeId: { in: people }, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } }, select: { employeeId: true, startDate: true, endDate: true } }),
    tx.employee.findMany({ where: { id: { in: people }, organizationId: ctx.orgId }, select: { id: true, employeeNumber: true, firstName: true, middleName: true, lastName: true } }),
  ]);
  // a 24-hour double (an approved exception) counts as two shifts on the same day
  const entries: CheckEntry[] = rows.flatMap((r) => {
    const base = { employeeId: r.employeeId, date: iso(r.date), clientId: r.roster.beat.clientId, rosterId: r.rosterId };
    return [{ ...base, shift: r.shiftDefinition }, ...(r.extraShiftDefinition ? [{ ...base, shift: r.extraShiftDefinition }] : [])];
  });
  const rules = new Map<string, ClientRule>(ruleRows.map((r) => [r.clientId, { weeklyHoursCap: r.weeklyHoursCap, minRestHours: r.minRestHours }]));
  const leaves = leaveRows.map((l) => ({ employeeId: l.employeeId, startDate: iso(l.startDate), endDate: iso(l.endDate) }));
  const who = new Map(emps.map((e) => [e.id, e]));
  return checkRosterEntries({ entries, rules, leaves })
    .filter((w) => w.rosterIds.includes(rosterId))
    .map((w) => ({ ...w, employeeNumber: who.get(w.employeeId)?.employeeNumber ?? "", employeeName: who.get(w.employeeId) ? fullName(who.get(w.employeeId)!) : "" }));
}

export async function checkRoster(ctx: Ctx, rosterId: string) {
  assertCan(ctx, "operations.view");
  const [warnings, coverage, pairing] = await Promise.all([computeRosterWarnings(ctx, rosterId), computeCoverageWarnings(ctx, rosterId), computePairingWarnings(ctx, rosterId)]);
  return { warnings, coverage, pairing };
}
