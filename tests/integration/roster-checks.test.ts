import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createClient } from "@/server/services/clients";
import { createShiftDefinition } from "@/server/services/shift-definitions";
import { createRoster, publishRoster, setRosterEntry } from "@/server/services/rosters";
import { checkRoster, listClientRosterRules, setClientRosterRule } from "@/server/services/roster-checks";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * D3 slice 3a: warnings on rosters (weekly hours, minimum rest, approved leave) and the client's own settings for them.
 * Warnings only: nothing is blocked, nothing is paid. 2089-03-07 is a Monday (1 March 2089 is a Tuesday). Invented data only.
 */
const Y = 2088;
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`; // M(7) is a Monday
const day = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

describe("roster warnings", () => {
  let w: AttendanceWorld;
  let D: string;
  let N: string;
  let r1: string;
  let r2: string;

  const warns = async (rosterId: string, who = w.ops) => (await checkRoster(who, rosterId)).warnings;
  const set = (rosterId: string, employeeId: string, date: string, shiftDefinitionId: string | null) => setRosterEntry(w.ops, rosterId, { employeeId, date, shiftDefinitionId });

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    D = (await createShiftDefinition(w.ops, { ...day, code: "D12" })).id;
    N = (await createShiftDefinition(w.ops, { ...day, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
    r1 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Checks one", startDate: M(7), endDate: M(31) })).id;
    r2 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Checks two", startDate: M(7), endDate: M(31) })).id;
  });

  it("lists every client with blank settings, then saves a client's own limits, audits it, and clears it", async () => {
    const before = await listClientRosterRules(w.ops);
    const mine = before.find((c) => c.clientId === w.client.id)!;
    expect(mine).toMatchObject({ weeklyHoursCap: null, minRestHours: null });
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: 50, minRestHours: 10 });
    expect((await listClientRosterRules(w.ops)).find((c) => c.clientId === w.client.id)).toMatchObject({ weeklyHoursCap: 50, minRestHours: 10 });
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: null, minRestHours: null });
    expect((await listClientRosterRules(w.ops)).find((c) => c.clientId === w.client.id)).toMatchObject({ weeklyHoursCap: null, minRestHours: null });
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "CLIENT_ROSTER_RULE_SET", entityId: w.client.id } });
    expect(rows).toHaveLength(2);
  });

  it("refuses unusable settings, and a client that is not this company's", async () => {
    await expect(setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: 0, minRestHours: null })).rejects.toThrow(/hours/i);
    await expect(setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: null, minRestHours: 30 })).rejects.toThrow(/24/);
    const t2 = await isolatedOrg();
    const admin2 = await attendanceActor(t2.org.id, "COMPANY_ADMIN", uid());
    const foreign = await createClient(admin2, { name: `Foreign ${uid()}` });
    await expect(setClientRosterRule(w.ops, { clientId: foreign.id, weeklyHoursCap: 40, minRestHours: null })).rejects.toThrow(/not found/i);
    expect((await listClientRosterRules(w.ops)).map((c) => c.clientId)).not.toContain(foreign.id);
  });

  it("warns about more paid hours in a week than the limit, and stops when the client's own limit allows it", async () => {
    for (let n = 7; n <= 12; n++) await set(r1, w.emp.id, M(n), D); // Monday to Saturday: 6 x 11 paid hours = 66
    const hours = (await warns(r1)).filter((x) => x.kind === "WEEKLY_HOURS" && x.employeeId === w.emp.id && x.date === M(7));
    expect(hours).toHaveLength(1);
    expect(hours[0].message).toMatch(/66h/);
    expect(hours[0].employeeNumber).toBe(w.emp.employeeNumber);
    expect((await warns(r1)).filter((x) => x.employeeId === w.emp2.id && x.kind === "WEEKLY_HOURS")).toEqual([]);
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: 70, minRestHours: null });
    expect((await warns(r1)).filter((x) => x.kind === "WEEKLY_HOURS" && x.date === M(7))).toEqual([]);
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: null, minRestHours: null });
  });

  it("warns about too little rest between a night shift and the next day shift", async () => {
    await set(r1, w.emp2.id, M(14), N); // ends 07:00 on the 15th
    await set(r1, w.emp2.id, M(15), D); // starts 07:00 on the 15th: no rest
    const rest = (await warns(r1)).filter((x) => x.kind === "MIN_REST" && x.employeeId === w.emp2.id);
    expect(rest).toHaveLength(1);
    expect(rest[0].date).toBe(M(15));
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: null, minRestHours: 0 });
    expect((await warns(r1)).filter((x) => x.kind === "MIN_REST" && x.employeeId === w.emp2.id)).toHaveLength(0); // zero means no rest check (a gap of exactly nothing is not an overlap)
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: null, minRestHours: null });
  });

  it("adds a person's hours over every roster of the week, and each roster's check shows it", async () => {
    for (let n = 21; n <= 24; n++) await set(r1, w.emp.id, M(n), D); // 44 hours
    for (let n = 25; n <= 27; n++) await set(r2, w.emp.id, M(n), D); // 33 hours in the other roster
    for (const id of [r1, r2]) {
      const hit = (await warns(id)).filter((x) => x.kind === "WEEKLY_HOURS" && x.employeeId === w.emp.id && x.date === M(21));
      expect(hit, id).toHaveLength(1);
      expect(hit[0].message).toMatch(/77h/);
      expect(hit[0].rosterIds.sort()).toEqual([r1, r2].sort());
    }
  });

  it("warns about a shift on approved leave, and not about leave that is only requested", async () => {
    const leave = (status: "APPROVED" | "PENDING", from: string, to: string) =>
      db.leaveRequest.create({ data: { organizationId: w.t.org.id, employeeId: w.emp2.id, cycleStart: new Date(`2089-01-01T00:00:00Z`), cycleEnd: new Date(`2089-12-31T00:00:00Z`), startDate: new Date(`${from}T00:00:00Z`), endDate: new Date(`${to}T00:00:00Z`), workingDays: 1, status, requestedBy: "Test" } });
    await leave("APPROVED", M(29), M(30));
    await leave("PENDING", M(31), M(31));
    await set(r1, w.emp2.id, M(30), D);
    await set(r1, w.emp2.id, M(31), D);
    const l = (await warns(r1)).filter((x) => x.kind === "LEAVE" && x.employeeId === w.emp2.id);
    expect(l.map((x) => x.date)).toEqual([M(30)]);
  });

  it("only warns: the roster can still be saved and published, and the publish records how many warnings there were", async () => {
    const before = (await warns(r1)).length;
    expect(before).toBeGreaterThan(0);
    const published = await publishRoster(w.ops, r1);
    expect(published.status).toBe("PUBLISHED");
    expect(published.warningCount).toBe(before);
    const row = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "ROSTER_PUBLISHED", entityId: r1 } });
    expect((row!.newValue as { warningCount?: number }).warningCount).toBe(before);
  });

  it("a roster with nothing wrong has no warnings", async () => {
    const clean = await createRoster(w.ops, { beatId: w.other.id, name: "Clean", startDate: M(6), endDate: M(12) });
    expect((await warns(clean.id)).filter((x) => x.employeeId === w.emp.id)).toEqual([]);
    expect(await warns(clean.id)).toEqual([]);
  });

  it("is open to read for those who see operations and to change only for those who manage it", async () => {
    expect((await listClientRosterRules(w.auditor)).length).toBeGreaterThan(0);
    expect((await checkRoster(w.auditor, r1)).warnings.length).toBeGreaterThan(0);
    const employee = await attendanceActor(w.t.org.id, "EMPLOYEE", uid());
    await expect(listClientRosterRules(employee)).rejects.toThrow(/permission/i);
    await expect(checkRoster(employee, r1)).rejects.toThrow(/permission/i);
    for (const who of [w.auditor, w.payroll, w.fin]) await expect(setClientRosterRule(who, { clientId: w.client.id, weeklyHoursCap: 40, minRestHours: null })).rejects.toThrow(/permission/i);
  });

  it("is invisible and untouchable to another company", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    await expect(checkRoster(other, r1)).rejects.toThrow(/not found/i);
    expect(await listClientRosterRules(other)).toEqual([]);
  });

  it("changes nothing about attendance, deployments or pay", async () => {
    const dep = await db.deployment.count({ where: { organizationId: w.t.org.id } });
    const work = await db.workRegister.count({ where: { organizationId: w.t.org.id } });
    await warns(r1);
    await setClientRosterRule(w.ops, { clientId: w.client.id, weeklyHoursCap: 55, minRestHours: 9 });
    expect(await db.deployment.count({ where: { organizationId: w.t.org.id } })).toBe(dep);
    expect(await db.workRegister.count({ where: { organizationId: w.t.org.id } })).toBe(work);
  });
});
