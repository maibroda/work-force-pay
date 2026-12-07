import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createShiftDefinition, setShiftDefinitionActive } from "@/server/services/shift-definitions";
import {
  createRoster,
  createRotation,
  generateFromRotation,
  getRoster,
  importRosterEntries,
  listRosters,
  listRotations,
  lockRoster,
  publishRoster,
  removeRosterEntry,
  setRosterEntry,
  setRotationPattern,
  unpublishRoster,
} from "@/server/services/rosters";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * D3 slice 2: rosters. A roster is a plan only: it never pays anyone and never changes attendance, a deployment or a payroll.
 * The fixture company has two guards deployed to the first site since the year before Y. Invented data only.
 */
const Y = 2089;
const day = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

describe("rosters", () => {
  let w: AttendanceWorld;
  let D: string; // shift ids
  let N: string;
  let rotationId: string;
  let rosterId: string;

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    D = (await createShiftDefinition(w.ops, { ...day, code: "D12" })).id;
    N = (await createShiftDefinition(w.ops, { ...day, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
  });

  it("makes a rotation of up to eight weeks, all days off until the pattern is set", async () => {
    const r = await createRotation(w.ops, { name: "Two weeks", cycleWeeks: 2 });
    rotationId = r.id;
    expect(r).toMatchObject({ name: "Two weeks", cycleWeeks: 2 });
    await expect(createRotation(w.ops, { name: "Two weeks", cycleWeeks: 1 })).rejects.toThrow(/already/i);
    await expect(createRotation(w.ops, { name: "Too short", cycleWeeks: 0 })).rejects.toThrow(/week/i);
    await expect(createRotation(w.ops, { name: "Too long", cycleWeeks: 9 })).rejects.toThrow(/week/i);
    const cells = [];
    for (let weekday = 0; weekday < 5; weekday++) {
      cells.push({ week: 0, weekday, shiftDefinitionId: D });
      cells.push({ week: 1, weekday, shiftDefinitionId: N });
    }
    await setRotationPattern(w.ops, rotationId, cells);
    const list = await listRotations(w.ops);
    const mine = list.find((x) => x.id === rotationId)!;
    expect(mine.cells.filter((c) => c.shiftDefinitionId === D)).toHaveLength(5);
    expect(mine.cells.filter((c) => c.shiftDefinitionId === N)).toHaveLength(5);
  });

  it("refuses a pattern with a week or weekday that does not exist, a retired shift or another company's shift", async () => {
    await expect(setRotationPattern(w.ops, rotationId, [{ week: 2, weekday: 0, shiftDefinitionId: D }])).rejects.toThrow(/week/i);
    await expect(setRotationPattern(w.ops, rotationId, [{ week: 0, weekday: 7, shiftDefinitionId: D }])).rejects.toThrow(/day/i);
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    const foreign = (await createShiftDefinition(other, { ...day, code: "D12" })).id;
    await expect(setRotationPattern(w.ops, rotationId, [{ week: 0, weekday: 0, shiftDefinitionId: foreign }])).rejects.toThrow(/shift/i);
    const retired = (await createShiftDefinition(w.ops, { ...day, code: "OLD" })).id;
    await setShiftDefinitionActive(w.ops, retired, false);
    await expect(setRotationPattern(w.ops, rotationId, [{ week: 0, weekday: 0, shiftDefinitionId: retired }])).rejects.toThrow(/retired|active/i);
  });

  it("makes a draft roster for one site and a range of dates, refusing a bad range or another company's site", async () => {
    const r = await createRoster(w.ops, { beatId: w.beat.id, name: "March", startDate: `${Y}-03-01`, endDate: `${Y}-03-28` });
    rosterId = r.id;
    expect(r).toMatchObject({ status: "DRAFT", beatId: w.beat.id });
    await expect(createRoster(w.ops, { beatId: w.beat.id, name: "Backwards", startDate: `${Y}-03-10`, endDate: `${Y}-03-01` })).rejects.toThrow(/end/i);
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    await expect(createRoster(other, { beatId: w.beat.id, name: "Theirs", startDate: `${Y}-03-01`, endDate: `${Y}-03-28` })).rejects.toThrow(/not found/i);
  });

  it("fills the draft from a rotation: each person from their own week, only on days they are deployed to the site", async () => {
    const res = await generateFromRotation(w.ops, rosterId, { rotationId, anchorDate: `${Y}-03-01`, assignments: [{ employeeId: w.emp.id, weekOffset: 0 }, { employeeId: w.emp2.id, weekOffset: 1 }] });
    expect(res.created).toBe(2 * 20); // four weeks, five working days each, two people
    expect(res.skippedNotDeployed).toBe(0);
    const roster = await getRoster(w.ops, rosterId);
    const cell = (eid: string, date: string) => roster.entries.find((e) => e.employeeId === eid && e.date.toISOString().slice(0, 10) === date)?.shiftDefinitionId ?? null;
    // 1 March is a Monday in 2089? Use the pattern relative to the anchor's week, whichever weekday it is.
    const monday = roster.entries.map((e) => e.date.toISOString().slice(0, 10)).sort()[0];
    expect(cell(w.emp.id, monday)).toBe(D);
    expect(cell(w.emp2.id, monday)).toBe(N); // offset by one week
  });

  it("generating again replaces what was generated, never what a person typed or imported", async () => {
    const before = await getRoster(w.ops, rosterId);
    const first = before.entries.filter((e) => e.employeeId === w.emp.id).sort((a, b) => a.date.getTime() - b.date.getTime())[0];
    const dayIso = first.date.toISOString().slice(0, 10);
    await setRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: dayIso, shiftDefinitionId: N }); // typed by hand
    const res = await generateFromRotation(w.ops, rosterId, { rotationId, anchorDate: `${Y}-03-01`, assignments: [{ employeeId: w.emp.id, weekOffset: 0 }] });
    expect(res.keptTyped).toBeGreaterThanOrEqual(1);
    const after = await getRoster(w.ops, rosterId);
    const e = after.entries.find((x) => x.employeeId === w.emp.id && x.date.toISOString().slice(0, 10) === dayIso)!;
    expect(e.shiftDefinitionId).toBe(N);
    expect(e.source).toBe("MANUAL");
    expect(after.entries.filter((x) => x.employeeId === w.emp.id && x.source === "GENERATED").length).toBe(before.entries.filter((x) => x.employeeId === w.emp.id).length - 1);
  });

  it("types an entry by hand: a shift, a day off or a removal; refuses people not deployed there, retired shifts and dates outside the roster", async () => {
    const d1 = `${Y}-03-20`;
    await setRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: d1, shiftDefinitionId: null }); // a day off
    let roster = await getRoster(w.ops, rosterId);
    expect(roster.entries.find((e) => e.employeeId === w.emp.id && e.date.toISOString().slice(0, 10) === d1)).toMatchObject({ shiftDefinitionId: null, source: "MANUAL" });
    await removeRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: d1 });
    roster = await getRoster(w.ops, rosterId);
    expect(roster.entries.find((e) => e.employeeId === w.emp.id && e.date.toISOString().slice(0, 10) === d1)).toBeUndefined();
    await expect(setRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: `${Y}-04-05`, shiftDefinitionId: D })).rejects.toThrow(/between|outside/i);
    const retired = (await createShiftDefinition(w.ops, { ...day, code: "OLD2" })).id;
    await setShiftDefinitionActive(w.ops, retired, false);
    await expect(setRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: d1, shiftDefinitionId: retired })).rejects.toThrow(/retired|active/i);
    const elsewhere = await createRoster(w.ops, { beatId: w.other.id, name: "Other site", startDate: `${Y}-03-01`, endDate: `${Y}-03-28` });
    await expect(setRosterEntry(w.ops, elsewhere.id, { employeeId: w.emp.id, date: d1, shiftDefinitionId: D })).rejects.toThrow(/deployed/i);
    const gen = await generateFromRotation(w.ops, elsewhere.id, { rotationId, anchorDate: `${Y}-03-01`, assignments: [{ employeeId: w.emp.id, weekOffset: 0 }] });
    expect(gen.created).toBe(0);
    expect(gen.skippedNotDeployed).toBeGreaterThan(0);
  });

  it("publishes, refuses a second published plan for the same site and dates, locks, and then refuses every change", async () => {
    await publishRoster(w.ops, rosterId);
    expect((await getRoster(w.ops, rosterId)).status).toBe("PUBLISHED");
    await expect(setRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: `${Y}-03-21`, shiftDefinitionId: D })).rejects.toThrow(/draft/i);
    await expect(generateFromRotation(w.ops, rosterId, { rotationId, anchorDate: `${Y}-03-01`, assignments: [{ employeeId: w.emp.id, weekOffset: 0 }] })).rejects.toThrow(/draft/i);
    const clash = await createRoster(w.ops, { beatId: w.beat.id, name: "Overlaps", startDate: `${Y}-03-15`, endDate: `${Y}-04-10` });
    await setRosterEntry(w.ops, clash.id, { employeeId: w.emp.id, date: `${Y}-03-16`, shiftDefinitionId: D });
    await expect(publishRoster(w.ops, clash.id)).rejects.toThrow(/already|overlap/i);
    await unpublishRoster(w.ops, rosterId); // a published plan can go back to draft
    expect((await getRoster(w.ops, rosterId)).status).toBe("DRAFT");
    await publishRoster(w.ops, rosterId);
    await lockRoster(w.ops, rosterId);
    expect((await getRoster(w.ops, rosterId)).status).toBe("LOCKED");
    await expect(unpublishRoster(w.ops, rosterId)).rejects.toThrow(/locked/i);
    await expect(removeRosterEntry(w.ops, rosterId, { employeeId: w.emp.id, date: `${Y}-03-02` })).rejects.toThrow(/draft/i);
    await expect(publishRoster(w.ops, rosterId)).rejects.toThrow(/draft/i);
  });

  it("imports a sheet all or nothing: a bad row refuses the whole file and says which rows", async () => {
    const r = await createRoster(w.ops, { beatId: w.beat.id, name: "Imported", startDate: `${Y}-06-01`, endDate: `${Y}-06-14` });
    const num = (await db.employee.findUniqueOrThrow({ where: { id: w.emp.id } })).employeeNumber;
    const bad = await importRosterEntries(w.ops, r.id, [
      { row: 2, employeeNumber: num, date: `${Y}-06-01`, shift: "D12" },
      { row: 3, employeeNumber: "NO-SUCH", date: `${Y}-06-01`, shift: "D12" },
      { row: 4, employeeNumber: num, date: `${Y}-06-02`, shift: "ZZZ" },
      { row: 5, employeeNumber: num, date: `${Y}-07-01`, shift: "D12" },
    ]);
    expect(bad.saved).toBe(0);
    expect(bad.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect((await getRoster(w.ops, r.id)).entries).toHaveLength(0);
    const ok = await importRosterEntries(w.ops, r.id, [
      { row: 2, employeeNumber: num, date: `${Y}-06-01`, shift: "D12" },
      { row: 3, employeeNumber: num, date: `${Y}-06-02`, shift: "OFF" },
    ]);
    expect(ok).toMatchObject({ saved: 2, errors: [] });
    const got = await getRoster(w.ops, r.id);
    expect(got.entries.map((e) => e.source)).toEqual(["IMPORT", "IMPORT"]);
    expect(got.entries.find((e) => e.shiftDefinitionId === null)).toBeDefined();
  });

  it("is audited from the draft to the lock", async () => {
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entity: { in: ["Roster", "RosterRotation"] } } });
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["ROSTER_ROTATION_CREATED", "ROSTER_ROTATION_PATTERN_SET", "ROSTER_CREATED", "ROSTER_GENERATED", "ROSTER_PUBLISHED", "ROSTER_UNPUBLISHED", "ROSTER_LOCKED", "ROSTER_IMPORTED"]) expect(actions.has(a), a).toBe(true);
  });

  it("is open to read for those who see operations and to change only for those who manage it", async () => {
    expect((await listRosters(w.auditor, {})).length).toBeGreaterThan(0);
    const employee = await attendanceActor(w.t.org.id, "EMPLOYEE", uid());
    await expect(listRosters(employee, {})).rejects.toThrow(/permission/i);
    for (const who of [w.auditor, w.payroll, w.fin]) {
      await expect(createRoster(who, { beatId: w.beat.id, name: "No", startDate: `${Y}-08-01`, endDate: `${Y}-08-07` })).rejects.toThrow(/permission/i);
      await expect(createRotation(who, { name: "No", cycleWeeks: 1 })).rejects.toThrow(/permission/i);
      await expect(publishRoster(who, rosterId)).rejects.toThrow(/permission/i);
    }
  });

  it("is invisible and untouchable to another company", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    expect(await listRosters(other, {})).toEqual([]);
    expect(await listRotations(other)).toEqual([]);
    await expect(getRoster(other, rosterId)).rejects.toThrow(/not found/i);
    await expect(publishRoster(other, rosterId)).rejects.toThrow(/not found/i);
    await expect(setRosterEntry(other, rosterId, { employeeId: w.emp.id, date: `${Y}-03-02`, shiftDefinitionId: null })).rejects.toThrow(/not found/i);
    await expect(generateFromRotation(other, rosterId, { rotationId, anchorDate: `${Y}-03-01`, assignments: [] })).rejects.toThrow(/not found/i);
  });

  it("changes nothing about attendance, deployments or pay", async () => {
    const dep = await db.deployment.count({ where: { organizationId: w.t.org.id } });
    const work = await db.workRegister.count({ where: { organizationId: w.t.org.id } });
    const r = await createRoster(w.ops, { beatId: w.beat.id, name: "Plan only", startDate: `${Y}-09-01`, endDate: `${Y}-09-07` });
    await setRosterEntry(w.ops, r.id, { employeeId: w.emp.id, date: `${Y}-09-02`, shiftDefinitionId: D });
    await publishRoster(w.ops, r.id);
    expect(await db.deployment.count({ where: { organizationId: w.t.org.id } })).toBe(dep);
    expect(await db.workRegister.count({ where: { organizationId: w.t.org.id } })).toBe(work);
  });
});
