import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createShiftDefinition, setShiftDefinitionActive } from "@/server/services/shift-definitions";
import { createRoster, publishRoster, setRosterEntry } from "@/server/services/rosters";
import { checkRoster } from "@/server/services/roster-checks";
import { listBeatRequirements, setBeatRequirements } from "@/server/services/roster-requirements";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * D3 slice 3b: what a site needs on each shift each weekday, and the coverage warnings on rosters.
 * Warnings only: nothing is blocked, nothing is paid. 2089-03-07 is a Monday (1 March 2089 is a Tuesday). Invented data only.
 */
const Y = 2088;
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`; // M(7) is a Monday
const day = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };
const everyDay = (shiftDefinitionId: string, requiredCount: number, weekdays = [0, 1, 2, 3, 4, 5, 6]) => weekdays.map((weekday) => ({ shiftDefinitionId, weekday, requiredCount }));

describe("site requirements and coverage warnings", () => {
  let w: AttendanceWorld;
  let D: string;
  let N: string;
  let r1: string;
  let r2: string;

  const coverage = async (rosterId: string, who = w.ops) => (await checkRoster(who, rosterId)).coverage;
  const set = (rosterId: string, employeeId: string, date: string, shiftDefinitionId: string | null) => setRosterEntry(w.ops, rosterId, { employeeId, date, shiftDefinitionId });

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    D = (await createShiftDefinition(w.ops, { ...day, code: "D12" })).id;
    N = (await createShiftDefinition(w.ops, { ...day, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
    r1 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Cover one", startDate: M(7), endDate: M(13) })).id;
    r2 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Cover two", startDate: M(7), endDate: M(13) })).id;
  });

  it("starts with no requirements, and a roster with none has no coverage warnings", async () => {
    const before = await listBeatRequirements(w.ops, w.beat.id);
    expect(before.cells).toEqual([]);
    expect(before.gaps).toBeNull();
    expect(before.shifts.map((s) => s.code).sort()).toEqual(["D12", "N12"]);
    await set(r1, w.emp.id, M(7), D);
    expect(await coverage(r1)).toEqual([]);
  });

  it("saves what a site needs, lists it with the hours nobody is required, and audits it", async () => {
    await setBeatRequirements(w.ops, w.beat.id, [...everyDay(D, 2), ...everyDay(N, 2)]);
    const full = await listBeatRequirements(w.ops, w.beat.id);
    expect(full.cells).toHaveLength(14);
    expect(full.cells[0]).toMatchObject({ weekday: 0, requiredCount: 2 });
    expect(full.gaps).toEqual([]); // day and night, every day: all 24 hours are required
    await setBeatRequirements(w.ops, w.beat.id, everyDay(D, 1, [0, 1, 2, 3, 4]));
    const day5 = await listBeatRequirements(w.ops, w.beat.id);
    expect(day5.cells).toHaveLength(5); // replaced, not added to
    expect(day5.gaps).toContain("Fri 19:00 to Mon 07:00");
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "BEAT_SHIFT_REQUIREMENTS_SET", entityId: w.beat.id } });
    expect(rows).toHaveLength(2);
    expect(await db.beatShiftRequirement.count({ where: { beatId: w.beat.id } })).toBe(5);
  });

  it("clearing the requirements removes the warnings", async () => {
    await setBeatRequirements(w.ops, w.beat.id, everyDay(D, 1));
    expect((await coverage(r1)).length).toBeGreaterThan(0);
    await setBeatRequirements(w.ops, w.beat.id, []);
    expect((await listBeatRequirements(w.ops, w.beat.id)).cells).toEqual([]);
    expect(await coverage(r1)).toEqual([]);
  });

  it("refuses a retired shift, a shift of another company, a bad day, a bad count and a repeated line", async () => {
    const old = (await createShiftDefinition(w.ops, { ...day, code: "OLD1", name: "Old" })).id;
    await setShiftDefinitionActive(w.ops, old, false);
    await expect(setBeatRequirements(w.ops, w.beat.id, everyDay(old, 1, [0]))).rejects.toThrow(/retired|not found/i);
    const t2 = await isolatedOrg();
    const admin2 = await attendanceActor(t2.org.id, "COMPANY_ADMIN", uid());
    const foreign = (await createShiftDefinition(admin2, { ...day, code: "F12" })).id;
    await expect(setBeatRequirements(w.ops, w.beat.id, everyDay(foreign, 1, [0]))).rejects.toThrow(/not found|retired/i);
    await expect(setBeatRequirements(w.ops, w.beat.id, everyDay(D, 1, [7]))).rejects.toThrow(/day/i);
    await expect(setBeatRequirements(w.ops, w.beat.id, everyDay(D, 0, [0]))).rejects.toThrow(/whole number/i);
    await expect(setBeatRequirements(w.ops, w.beat.id, [...everyDay(D, 1, [0]), ...everyDay(D, 2, [0])])).rejects.toThrow(/once|twice/i);
    expect((await listBeatRequirements(w.ops, w.beat.id)).cells).toEqual([]); // nothing half-saved
  });

  it("warns when a day or shift has fewer people than required, counting people over every roster of the site once", async () => {
    await setBeatRequirements(w.ops, w.beat.id, everyDay(D, 2));
    await set(r1, w.emp.id, M(7), D);
    await set(r1, w.emp2.id, M(7), D); // Monday: two of two
    await set(r1, w.emp.id, M(8), D); // Tuesday: one of two
    await set(r2, w.emp2.id, M(8), D); // Tuesday: the other roster adds a second person
    await set(r1, w.emp.id, M(9), D);
    await set(r2, w.emp.id, M(9), D); // Wednesday: the same person on both rosters is one person
    await set(r1, w.emp2.id, M(10), N); // Thursday: on the night shift, so the day shift has nobody
    const cov = await coverage(r1);
    const byDate = Object.fromEntries(cov.map((c) => [c.date, c]));
    expect(byDate[M(7)]).toBeUndefined();
    expect(byDate[M(8)]).toBeUndefined();
    expect(byDate[M(9)]).toMatchObject({ shiftCode: "D12", required: 2, planned: 1 });
    expect(byDate[M(9)].message).toMatch(/short by 1/i);
    expect(byDate[M(10)]).toMatchObject({ required: 2, planned: 0 });
    expect(cov.map((c) => c.date)).toEqual([M(9), M(10), M(11), M(12), M(13)]);
    expect((await coverage(r2)).map((c) => c.date)).toEqual([M(9), M(10), M(11), M(12), M(13)]); // the same view from the other roster
  });

  it("does not look at days outside the roster, or outside the site's own dates", async () => {
    const narrow = (await createRoster(w.ops, { beatId: w.beat.id, name: "Narrow", startDate: M(11), endDate: M(12) })).id;
    expect((await coverage(narrow)).map((c) => c.date)).toEqual([M(11), M(12)]);
    const beat = await db.beat.findUniqueOrThrow({ where: { id: w.beat.id } });
    const edited = await db.beat.update({ where: { id: w.beat.id }, data: { endDate: new Date(`${M(11)}T00:00:00Z`) } });
    try {
      expect((await coverage(narrow)).map((c) => c.date)).toEqual([M(11)]);
    } finally {
      await db.beat.update({ where: { id: w.beat.id }, data: { endDate: beat.endDate } });
    }
    expect(edited.id).toBe(beat.id);
  });

  it("only warns: the roster is still published, and the count recorded includes the coverage warnings", async () => {
    const pub = (await createRoster(w.ops, { beatId: w.beat.id, name: "Publish me", startDate: M(21), endDate: M(27) })).id;
    await setBeatRequirements(w.ops, w.beat.id, everyDay(D, 1));
    await set(pub, w.emp.id, M(21), D); // Monday covered; Tuesday to Sunday nobody
    const checked = await checkRoster(w.ops, pub);
    expect(checked.warnings).toEqual([]);
    expect(checked.coverage).toHaveLength(6);
    const published = await publishRoster(w.ops, pub);
    expect(published.status).toBe("PUBLISHED");
    expect(published.warningCount).toBe(6);
    const row = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "ROSTER_PUBLISHED", entityId: pub } });
    expect((row!.newValue as { warningCount?: number }).warningCount).toBe(6);
  });

  it("is open to read for those who see operations and to change only for those who manage it", async () => {
    expect((await listBeatRequirements(w.auditor, w.beat.id)).cells.length).toBeGreaterThan(0);
    expect((await checkRoster(w.auditor, r1)).coverage.length).toBeGreaterThan(0);
    const employee = await attendanceActor(w.t.org.id, "EMPLOYEE", uid());
    await expect(listBeatRequirements(employee, w.beat.id)).rejects.toThrow(/permission/i);
    await expect(checkRoster(employee, r1)).rejects.toThrow(/permission/i);
    for (const who of [w.auditor, w.payroll, w.fin]) await expect(setBeatRequirements(who, w.beat.id, everyDay(D, 1, [0]))).rejects.toThrow(/permission/i);
  });

  it("is invisible and untouchable to another company", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    await expect(listBeatRequirements(other, w.beat.id)).rejects.toThrow(/not found/i);
    await expect(setBeatRequirements(other, w.beat.id, [])).rejects.toThrow(/not found/i);
    await expect(checkRoster(other, r1)).rejects.toThrow(/not found/i);
  });

  it("changes nothing about attendance, deployments or pay", async () => {
    const dep = await db.deployment.count({ where: { organizationId: w.t.org.id } });
    const work = await db.workRegister.count({ where: { organizationId: w.t.org.id } });
    await coverage(r1);
    await setBeatRequirements(w.ops, w.beat.id, everyDay(D, 3));
    expect(await db.deployment.count({ where: { organizationId: w.t.org.id } })).toBe(dep);
    expect(await db.workRegister.count({ where: { organizationId: w.t.org.id } })).toBe(work);
  });
});
