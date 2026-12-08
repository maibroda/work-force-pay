import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { createShiftDefinition } from "@/server/services/shift-definitions";
import { createRoster, publishRoster, setRosterEntry } from "@/server/services/rosters";
import { correctPunch, getPunchSetting, punchReport, recordPunch, setPunchTimesEnabled, type RawPunchInput } from "@/server/services/punches";
import { createEmployee } from "@/server/services/employees";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";

/**
 * D4 slice 1: punch times (arrived / left) entered by a supervisor or a shared device, shown against the rostered shift. Display only: nothing here touches hours, attendance days,
 * deployments or pay. 2026-11-02 is a Monday. Past dates only, because a punch in the future is refused. Invented data only.
 */
const Y = 2026;
const N = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
const base = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

describe("punch times", () => {
  let w: AttendanceWorld;
  let D: string;
  let NIGHT: string;
  let roster: string;
  let outsider: { id: string };
  let recorder: Awaited<ReturnType<typeof attendanceActor>>;

  const rec = (kind: "IN" | "OUT", employeeId: string, at: string, extra: Partial<RawPunchInput> = {}, who = w.ops) => recordPunch(who, { kind, employeeId, beatId: w.beat.id, punchedAt: at, source: "SUPERVISOR", deviceAt: null, ...extra });
  const report = (from = N(2), to = N(8), who = w.auditor, beatId = w.beat.id) => punchReport(who, { from, to, beatId });
  const rowOf = async (employeeId: string, date: string) => (await report()).rows.find((r) => r.employeeId === employeeId && r.date === date);

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    recorder = await attendanceActor(w.t.org.id, "SUPERVISOR", w.tag);
    D = (await createShiftDefinition(w.ops, { ...base, code: "D12" })).id;
    NIGHT = (await createShiftDefinition(w.ops, { ...base, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
    roster = (await createRoster(w.ops, { beatId: w.beat.id, name: "Punch week", startDate: N(2), endDate: N(8) })).id;
    await setRosterEntry(w.ops, roster, { employeeId: w.emp.id, date: N(2), shiftDefinitionId: D });
    await setRosterEntry(w.ops, roster, { employeeId: w.emp2.id, date: N(3), shiftDefinitionId: NIGHT });
    await setRosterEntry(w.ops, roster, { employeeId: w.emp.id, date: N(4), shiftDefinitionId: D });
    await publishRoster(w.ops, roster);
    const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: w.t.org.id, name: `Punch PFA ${w.tag}`, createdBy: "Test" } });
    outsider = await createEmployee(w.hr, { firstName: "Pun", lastName: `Out${w.tag}`, employmentDate: `${Y - 1}-06-01`, categoryId: w.t.guardId, stateOfResidence: "Lagos", nhfContributes: true, taxId: `TIN${w.tag}PUN1234`, pfa: pfa.name, pensionPin: `PEN${w.tag}PU98`, bankName: "GTBank", accountNumber: `75${String(Date.now()).slice(-7)}4`, accountName: `PUN OUT ${w.tag}` });
  });

  it("is off until an administrator switches it on; the switch needs the settings right and is audited", async () => {
    expect(await getPunchSetting(w.ops)).toEqual({ enabled: false });
    await expect(rec("IN", w.emp.id, `${N(2)}T07:00`)).rejects.toThrow(/not switched on/);
    await expect(setPunchTimesEnabled(w.ops, true)).rejects.toThrow();
    await expect(setPunchTimesEnabled(w.payroll, true)).rejects.toThrow();
    await setPunchTimesEnabled(w.admin, true);
    expect(await getPunchSetting(w.auditor)).toEqual({ enabled: true });
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "PUNCH_TIMES_SWITCHED" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].newValue)).toContain("punchTimesEnabled");
  });

  it("only people who record attendance can record; auditor, payroll and finance cannot", async () => {
    for (const who of [w.auditor, w.payroll, w.fin]) await expect(rec("IN", w.emp.id, `${N(2)}T07:00`, {}, who)).rejects.toThrow();
  });

  it("the worked example: a day shift, arriving 12 minutes late and leaving 30 minutes early", async () => {
    await rec("IN", w.emp.id, `${N(2)}T07:12`, {}, recorder);
    await rec("OUT", w.emp.id, `${N(2)}T18:30`, {}, recorder);
    expect(await rowOf(w.emp.id, N(2))).toMatchObject({ shiftCodes: ["D12"], lateMinutes: 12, earlyMinutes: 30, missingIn: false, missingOut: false, notRostered: false });
    const stored = await db.attendancePunch.findMany({ where: { employeeId: w.emp.id }, orderBy: { punchedAt: "asc" } });
    expect(stored.map((p) => [p.kind, p.punchedAt.toISOString(), p.localDate.toISOString().slice(0, 10)])).toEqual([
      ["IN", "2026-11-02T06:12:00.000Z", N(2)], // Lagos 07:12 is 06:12 UTC
      ["OUT", "2026-11-02T17:30:00.000Z", N(2)],
    ]);
  });

  it("a night shift stays on its start date, and is measured across midnight", async () => {
    await rec("IN", w.emp2.id, `${N(3)}T19:20`);
    await rec("OUT", w.emp2.id, `${N(4)}T06:30`);
    const out = await db.attendancePunch.findFirstOrThrow({ where: { employeeId: w.emp2.id, kind: "OUT" } });
    expect(out.localDate.toISOString().slice(0, 10)).toBe(N(3));
    expect(await rowOf(w.emp2.id, N(3))).toMatchObject({ shiftCodes: ["N12"], lateMinutes: 20, earlyMinutes: 30 });
    expect(await rowOf(w.emp2.id, N(4))).toBeUndefined();
  });

  it("flags a device clock more than 5 minutes from the server's, and not one within 5", async () => {
    const off = await rec("IN", w.emp.id, `${N(4)}T07:00`, { deviceAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(off.clockSkewed).toBe(true);
    const ok = await rec("OUT", w.emp.id, `${N(4)}T19:00`, { deviceAt: new Date(Date.now() + 2 * 60_000).toISOString() });
    expect(ok.clockSkewed).toBe(false);
    expect(await rowOf(w.emp.id, N(4))).toMatchObject({ skewed: true });
    const row = await db.attendancePunch.findUniqueOrThrow({ where: { id: off.id } });
    expect(row.deviceAt).not.toBeNull();
    expect(Math.abs(row.deviceAt!.getTime() - row.serverAt.getTime())).toBeGreaterThan(5 * 60_000);
  });

  it("refuses a time in the future, a duplicate, an invalid device time, a person who is not deployed, one's own times, and another company's person or site", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await expect(rec("IN", w.emp.id, `${tomorrow}T07:00`)).rejects.toThrow(/future/);
    await expect(rec("IN", w.emp.id, `${N(2)}T07:12`)).rejects.toThrow(/already been recorded/);
    await expect(rec("IN", w.emp.id, `${N(5)}T07:00`, { deviceAt: "yesterday" })).rejects.toThrow(/device time/);
    await expect(rec("IN", outsider.id, `${N(5)}T07:00`)).rejects.toThrow(/not deployed/);
    await expect(rec("IN", w.emp.id, `${N(5)}T07:00`, {}, { ...w.ops, employeeId: w.emp.id })).rejects.toThrow(/your own/);
    await expect(rec("IN", w.emp.id, "2026-11-05 07:00")).rejects.toThrow(/YYYY-MM-DDTHH:mm/);
    await expect(rec("BREAK" as never, w.emp.id, `${N(5)}T07:00`)).rejects.toThrow(/arrived or left/);
    const other = await attendanceWorld(Y);
    await setPunchTimesEnabled(other.admin, true);
    await expect(rec("IN", other.emp.id, `${N(5)}T07:00`)).rejects.toThrow(/not found/);
    await expect(recordPunch(w.ops, { kind: "IN", employeeId: w.emp.id, beatId: other.beat.id, punchedAt: `${N(5)}T07:00`, source: "SUPERVISOR", deviceAt: null })).rejects.toThrow(/Site not found/);
  });

  it("a leaving time at a different site from the arrival is refused", async () => {
    await rec("IN", w.emp.id, `${N(6)}T07:00`);
    await expect(recordPunch(w.ops, { kind: "OUT", employeeId: w.emp.id, beatId: w.other.id, punchedAt: `${N(6)}T19:00`, source: "SUPERVISOR", deviceAt: null })).rejects.toThrow(/different site/);
  });

  it("a punch on a day the person is not rostered is shown as such, and a rostered past day with no punch shows as missing", async () => {
    expect(await rowOf(w.emp.id, N(6))).toMatchObject({ notRostered: true, shiftCodes: [], lateMinutes: null, missingOut: true });
    await setPunchTimesEnabled(w.admin, true);
    const empty = await punchReport(w.auditor, { from: N(2), to: N(8), beatId: w.beat.id });
    expect(empty.rows.every((r) => r.date >= N(2) && r.date <= N(8))).toBe(true);
  });

  it("a correction is a new row that replaces the old one; the original stays, and the reason is required", async () => {
    const wrong = await db.attendancePunch.findFirstOrThrow({ where: { employeeId: w.emp.id, kind: "IN", localDate: d(N(2)) } });
    await expect(correctPunch(w.ops2, wrong.id, { punchedAt: `${N(2)}T07:05`, reason: "   " })).rejects.toThrow(/reason/);
    const fixed = await correctPunch(w.ops2, wrong.id, { punchedAt: `${N(2)}T07:05`, reason: "Supervisor typed the wrong time" });
    expect(await db.attendancePunch.count({ where: { employeeId: w.emp.id, kind: "IN", localDate: d(N(2)) } })).toBe(2); // the original is kept
    const row = await db.attendancePunch.findUniqueOrThrow({ where: { id: fixed.id } });
    expect(row).toMatchObject({ supersedesId: wrong.id, reason: "Supervisor typed the wrong time", recordedByUserId: w.ops2.userId });
    expect(await rowOf(w.emp.id, N(2))).toMatchObject({ lateMinutes: 5, inPunch: { corrected: true } });
    await expect(correctPunch(w.ops2, wrong.id, { punchedAt: `${N(2)}T07:01`, reason: "again" })).rejects.toThrow(/already been corrected/);
  });

  it("who may correct: not the person who recorded it, not the person it is about, nobody without the approval right", async () => {
    const mine = await rec("IN", w.emp2.id, `${N(7)}T07:00`, {}, w.ops2);
    await expect(correctPunch(w.ops2, mine.id, { punchedAt: `${N(7)}T07:10`, reason: "my own" })).rejects.toThrow(/someone else/);
    await expect(correctPunch({ ...w.admin, employeeId: w.emp2.id }, mine.id, { punchedAt: `${N(7)}T07:10`, reason: "it is me" })).rejects.toThrow(/about you/);
    for (const who of [w.auditor, w.payroll, w.fin, w.hr, recorder]) await expect(correctPunch(who, mine.id, { punchedAt: `${N(7)}T07:10`, reason: "no right" })).rejects.toThrow();
    await correctPunch(w.admin, mine.id, { punchedAt: `${N(7)}T07:10`, reason: "Checked with the supervisor" });
  });

  it("a correction cannot put a leaving time before its arrival, or move a paired arrival to another day", async () => {
    const out = await db.attendancePunch.findFirstOrThrow({ where: { employeeId: w.emp.id, kind: "OUT", localDate: d(N(2)) } });
    await expect(correctPunch(w.ops2, out.id, { punchedAt: `${N(2)}T06:00`, reason: "before arrival" })).rejects.toThrow(/after the arrival/);
    await expect(correctPunch(w.ops2, out.id, { punchedAt: `${N(3)}T09:00`, reason: "too long" })).rejects.toThrow(/longer than 24/);
    const arrival = await db.attendancePunch.findFirstOrThrow({ where: { employeeId: w.emp.id, kind: "IN", localDate: d(N(2)), replacedBy: null } });
    await expect(correctPunch(w.admin, arrival.id, { punchedAt: `${N(3)}T07:00`, reason: "other day" })).rejects.toThrow(/another day/);
    await expect(correctPunch(w.admin, arrival.id, { punchedAt: `${N(2)}T19:00`, reason: "after leaving" })).rejects.toThrow(/before the leaving/);
  });

  it("punches are append-only: the database refuses an update or a delete", async () => {
    const any = await db.attendancePunch.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    await expect(db.attendancePunch.update({ where: { id: any.id }, data: { punchedAt: new Date() } })).rejects.toThrow(/cannot be changed or deleted/);
    await expect(db.attendancePunch.delete({ where: { id: any.id } })).rejects.toThrow(/cannot be changed or deleted/);
  });

  it("while the switch is off nothing can be recorded or corrected, but the report still reads", async () => {
    await setPunchTimesEnabled(w.admin, false);
    const any = await db.attendancePunch.findFirstOrThrow({ where: { organizationId: w.t.org.id, replacedBy: null } });
    await expect(rec("IN", w.emp.id, `${N(8)}T07:00`)).rejects.toThrow(/not switched on/);
    await expect(correctPunch(w.ops2, any.id, { punchedAt: `${N(2)}T07:05`, reason: "off" })).rejects.toThrow(/not switched on/);
    expect((await report()).rows.length).toBeGreaterThan(0);
    await setPunchTimesEnabled(w.admin, true);
  });

  it("the report needs a site of the caller's company and at most 31 days", async () => {
    await expect(report(N(8), N(2))).rejects.toThrow(/before the start/);
    await expect(report("2026-10-01", "2026-11-05")).rejects.toThrow(/at most 31/);
    await expect(report(N(2), N(8), w.auditor, "nope")).rejects.toThrow(/Site not found/);
  });

  it("another company cannot read or correct these punches", async () => {
    const other = await attendanceWorld(Y);
    await setPunchTimesEnabled(other.admin, true);
    await expect(punchReport(other.ops, { from: N(2), to: N(8), beatId: w.beat.id })).rejects.toThrow(/Site not found/);
    const any = await db.attendancePunch.findFirstOrThrow({ where: { organizationId: w.t.org.id, replacedBy: null } });
    await expect(correctPunch(other.ops2, any.id, { punchedAt: `${N(2)}T07:05`, reason: "not mine" })).rejects.toThrow(/not found/);
    expect((await punchReport(other.ops, { from: N(2), to: N(8), beatId: other.beat.id })).rows).toEqual([]);
  });

  it("audit entries carry ids and names of fields only, never times, reasons or names", async () => {
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: { in: ["PUNCH_RECORDED", "PUNCH_CORRECTED"] } } });
    expect(rows.length).toBeGreaterThan(5);
    const text = JSON.stringify(rows.map((r) => r.newValue));
    expect(text).not.toMatch(/wrong time|Checked with|T07:|2026-11|Att /);
    expect(rows.filter((r) => r.action === "PUNCH_CORRECTED").every((r) => JSON.stringify(r.newValue).includes("supersedesId"))).toBe(true);
  });

  it("changes nothing about attendance days, hourly time entries, deployments or payroll", async () => {
    const count = async () => [await db.workRegister.count({ where: { organizationId: w.t.org.id } }), await db.timeEntry.count({ where: { organizationId: w.t.org.id } }), await db.deployment.count({ where: { organizationId: w.t.org.id } }), await db.payrollRun.count({ where: { organizationId: w.t.org.id } })];
    const before = await count();
    await rec("IN", w.emp.id, `${N(8)}T07:00`);
    await rec("OUT", w.emp.id, `${N(8)}T19:00`);
    expect(await count()).toEqual(before);
  });
});
