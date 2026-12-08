import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createShiftDefinition } from "@/server/services/shift-definitions";
import { createRoster, lockRoster, publishRoster, setRosterEntry } from "@/server/services/rosters";
import { checkRoster } from "@/server/services/roster-checks";
import { setBeatRequirements } from "@/server/services/roster-requirements";
import { cancelException, decideException, getRosterExceptionsSetting, listExceptions, previewException, requestException, setRosterExceptionsEnabled, type RawException } from "@/server/services/roster-exceptions";
import { createEmployee } from "@/server/services/employees";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { d } from "@/lib/dates";

/**
 * Roster exceptions (D3 follow-on, piece 1): a swap, a cover or a 24-hour double is asked for by one person and decided by another. Only an approval changes the
 * roster PLAN; nothing here touches attendance, deployments or pay. 2089-03-07 is a Monday. Invented data only.
 */
const Y = 2088;
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`;
const base = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };
const none = { otherEmployeeId: null, otherDate: null, extraShiftDefinitionId: null };

describe("roster exceptions", () => {
  let w: AttendanceWorld;
  let D: string;
  let N: string;
  let r1: string; // draft, 7 to 13 March
  let rP: string; // published, 14 to 20 March
  let rL: string; // locked, 21 to 27 March
  let outsider: { id: string }; // not deployed at the site

  const cell = async (rosterId: string, employeeId: string, date: string) => db.rosterEntry.findFirst({ where: { rosterId, employeeId, date: d(date) } });
  const set = (rosterId: string, employeeId: string, date: string, shiftDefinitionId: string | null) => setRosterEntry(w.ops, rosterId, { employeeId, date, shiftDefinitionId });
  const ask = (rosterId: string, raw: Partial<RawException> & Pick<RawException, "kind" | "employeeId" | "date">, who = w.ops) => requestException(who, rosterId, { ...none, reason: "Family matter", ...raw });
  const row = (id: string) => db.rosterException.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    D = (await createShiftDefinition(w.ops, { ...base, code: "D12" })).id;
    N = (await createShiftDefinition(w.ops, { ...base, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
    r1 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Exc draft", startDate: M(7), endDate: M(13) })).id;
    rP = (await createRoster(w.ops, { beatId: w.beat.id, name: "Exc published", startDate: M(14), endDate: M(20) })).id;
    rL = (await createRoster(w.ops, { beatId: w.beat.id, name: "Exc locked", startDate: M(21), endDate: M(27) })).id;
    const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: w.t.org.id, name: `Exc PFA ${w.tag}`, createdBy: "Test" } });
    outsider = await createEmployee(w.hr, { firstName: "Exc", lastName: `Out${w.tag}`, employmentDate: `${Y - 1}-06-01`, categoryId: w.t.guardId, stateOfResidence: "Lagos", nhfContributes: true, taxId: `TIN${w.tag}OUT1234`, pfa: pfa.name, pensionPin: `PEN${w.tag}OU98`, bankName: "GTBank", accountNumber: `74${String(Date.now()).slice(-7)}3`, accountName: `EXC OUT ${w.tag}` });
    await set(r1, w.emp.id, M(8), D);
    await set(r1, w.emp2.id, M(8), N);
    await set(r1, w.emp.id, M(9), D);
    await set(r1, w.emp.id, M(10), D);
    await set(rP, w.emp.id, M(15), D);
    await set(rP, w.emp2.id, M(16), N);
    await set(rL, w.emp.id, M(22), D);
    await publishRoster(w.ops, rP);
    await publishRoster(w.ops, rL);
    await lockRoster(w.ops, rL);
  });

  it("is off until an administrator switches it on; the switch needs the settings right and is audited", async () => {
    expect(await getRosterExceptionsSetting(w.ops)).toEqual({ enabled: false });
    await expect(ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id })).rejects.toThrow(/not switched on/);
    await expect(setRosterExceptionsEnabled(w.ops, true)).rejects.toThrow();
    await expect(setRosterExceptionsEnabled(w.payroll, true)).rejects.toThrow();
    await setRosterExceptionsEnabled(w.admin, true);
    expect(await getRosterExceptionsSetting(w.auditor)).toEqual({ enabled: true });
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ROSTER_EXCEPTIONS_SWITCHED" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].newValue)).toContain("rosterExceptionsEnabled");
  });

  it("only people who manage operations can ask, and only people who approve attendance can decide", async () => {
    for (const who of [w.auditor, w.payroll, w.fin]) {
      await expect(ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id }, who)).rejects.toThrow();
    }
    const { id } = await ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id });
    for (const who of [w.auditor, w.payroll, w.fin, w.hr]) {
      await expect(decideException(who, id, "APPROVE")).rejects.toThrow();
      await expect(previewException(who, id)).rejects.toThrow();
    }
    await cancelException(w.ops, id);
  });

  it("asking changes nothing on the roster, and the person who asked cannot decide it", async () => {
    const { id } = await ask(r1, { kind: "SWAP", employeeId: w.emp.id, date: M(8), otherEmployeeId: w.emp2.id, otherDate: M(8) });
    expect((await cell(r1, w.emp.id, M(8)))?.shiftDefinitionId).toBe(D);
    expect((await cell(r1, w.emp2.id, M(8)))?.shiftDefinitionId).toBe(N);
    expect((await row(id)).status).toBe("REQUESTED");
    await expect(decideException(w.ops, id, "APPROVE")).rejects.toThrow(/cannot decide/);
    await expect(decideException(w.ops, id, "REJECT", "no")).rejects.toThrow(/cannot decide/);
    // the database refuses it as well
    await expect(db.rosterException.update({ where: { id }, data: { status: "APPROVED", decidedAt: new Date(), decidedBy: "x", decidedByUserId: w.ops.userId } })).rejects.toThrow();
    expect((await row(id)).status).toBe("REQUESTED");
  });

  it("a person the exception is about cannot decide it, even with the right to approve", async () => {
    const [pending] = (await listExceptions(w.ops, { rosterId: r1 })).filter((x) => x.status === "REQUESTED");
    const involved = { ...w.ops2, employeeId: w.emp.id };
    await expect(decideException(involved, pending.id, "APPROVE")).rejects.toThrow(/about/);
    expect(pending.involved.sort()).toEqual([w.emp.id, w.emp2.id].sort());
  });

  it("previews the warnings before and after, then rolls back: nothing is kept", async () => {
    const [pending] = (await listExceptions(w.ops, { rosterId: r1 })).filter((x) => x.status === "REQUESTED");
    const p = await previewException(w.ops2, pending.id);
    expect(p.ok).toBe(true);
    expect((await cell(r1, w.emp.id, M(8)))?.shiftDefinitionId).toBe(D);
    expect((await row(pending.id)).status).toBe("REQUESTED");
  });

  it("an approved same-day swap exchanges the two shifts, records the warning counts, and is audited with ids and field names only", async () => {
    const [pending] = (await listExceptions(w.ops, { rosterId: r1 })).filter((x) => x.status === "REQUESTED");
    await decideException(w.ops2, pending.id, "APPROVE", "Fine");
    const a = await cell(r1, w.emp.id, M(8));
    const b = await cell(r1, w.emp2.id, M(8));
    expect([a?.shiftDefinitionId, a?.source]).toEqual([N, "MANUAL"]);
    expect([b?.shiftDefinitionId, b?.source]).toEqual([D, "MANUAL"]);
    const r = await row(pending.id);
    expect(r).toMatchObject({ status: "APPROVED", decidedByUserId: w.ops2.userId, decisionNote: "Fine" });
    expect(r.warningsSeen).toMatchObject({ before: { total: expect.any(Number) }, after: { total: expect.any(Number) } });
    await expect(decideException(w.ops2, pending.id, "APPROVE")).rejects.toThrow(/already been decided/);
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entityId: pending.id } });
    expect(rows.map((x) => x.action).sort()).toEqual(["ROSTER_EXCEPTION_APPROVED", "ROSTER_EXCEPTION_REQUESTED"]);
    const text = JSON.stringify(rows.map((x) => x.newValue));
    expect(text).not.toMatch(/Family matter|Fine|Att /);
  });

  it("a cover makes the original person's day a day off (kept, not deleted) and gives the shift to the cover", async () => {
    const { id } = await ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id });
    await decideException(w.ops2, id, "APPROVE");
    expect(await cell(r1, w.emp.id, M(9))).toMatchObject({ shiftDefinitionId: null, source: "MANUAL" });
    expect(await cell(r1, w.emp2.id, M(9))).toMatchObject({ shiftDefinitionId: D, source: "MANUAL" });
  });

  it("a cover by someone not deployed at the site is refused when asked", async () => {
    await expect(ask(r1, { kind: "COVER", employeeId: w.emp2.id, date: M(9), otherEmployeeId: outsider.id })).rejects.toThrow(/not deployed/);
  });

  it("a 24-hour double adds a second shift to the same day, is counted in the checks, and a hand edit later clears it", async () => {
    await setBeatRequirements(w.ops, w.beat.id, [{ shiftDefinitionId: N, weekday: 3, requiredCount: 1 }]); // Thursday 10 March needs one night
    expect((await checkRoster(w.ops, r1)).coverage.map((x) => x.date)).toContain(M(10));
    const { id } = await ask(r1, { kind: "DOUBLE", employeeId: w.emp.id, date: M(10), extraShiftDefinitionId: N });
    const p = await previewException(w.ops2, id);
    expect(p.ok && p.after.coverage).toBeLessThan(p.ok ? p.before.coverage : 0);
    expect(p.ok && p.after.rest).toBeGreaterThan(p.ok ? p.before.rest : 99); // a day shift straight into a night shift is flagged to the approver
    await decideException(w.ops2, id, "APPROVE");
    expect(await cell(r1, w.emp.id, M(10))).toMatchObject({ shiftDefinitionId: D, extraShiftDefinitionId: N });
    const checked = await checkRoster(w.ops, r1);
    expect(checked.coverage.map((x) => x.date)).not.toContain(M(10));
    expect(checked.warnings.some((x) => x.kind === "MIN_REST" && x.employeeId === w.emp.id)).toBe(true);
    await set(r1, w.emp.id, M(10), D);
    expect((await cell(r1, w.emp.id, M(10)))?.extraShiftDefinitionId).toBeNull();
    await setBeatRequirements(w.ops, w.beat.id, []);
  });

  it("a double cannot be asked for on a day off or with the same shift", async () => {
    await expect(ask(r1, { kind: "DOUBLE", employeeId: w.emp.id, date: M(9), extraShiftDefinitionId: N })).rejects.toThrow(/not on a shift/);
    await expect(ask(r1, { kind: "DOUBLE", employeeId: w.emp.id, date: M(10), extraShiftDefinitionId: D })).rejects.toThrow();
  });

  it("rejecting needs a reason and changes nothing; cancelling changes nothing and works even with the switch off", async () => {
    const { id } = await ask(r1, { kind: "DOUBLE", employeeId: w.emp.id, date: M(10), extraShiftDefinitionId: N });
    await expect(decideException(w.ops2, id, "REJECT")).rejects.toThrow(/reason/);
    await decideException(w.ops2, id, "REJECT", "Too tired");
    expect(await row(id)).toMatchObject({ status: "REJECTED", decisionNote: "Too tired" });
    expect((await cell(r1, w.emp.id, M(10)))?.extraShiftDefinitionId).toBeNull();
    const other = await ask(r1, { kind: "DOUBLE", employeeId: w.emp.id, date: M(10), extraShiftDefinitionId: N });
    await setRosterExceptionsEnabled(w.admin, false);
    await expect(decideException(w.ops2, other.id, "APPROVE")).rejects.toThrow(/not switched on/);
    await cancelException(w.ops, other.id);
    expect((await row(other.id)).status).toBe("CANCELLED");
    await expect(cancelException(w.ops, other.id)).rejects.toThrow(/not been decided/);
    await setRosterExceptionsEnabled(w.admin, true);
  });

  it("an approval is refused when the roster has changed since it was asked for, and the preview says so", async () => {
    const { id } = await ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(10), otherEmployeeId: w.emp2.id });
    await set(r1, w.emp.id, M(10), N); // someone edits the day by hand meanwhile
    expect(await previewException(w.ops2, id)).toMatchObject({ ok: false, reason: expect.stringMatching(/changed/) });
    await expect(decideException(w.ops2, id, "APPROVE")).rejects.toThrow(/changed/);
    expect((await row(id)).status).toBe("REQUESTED");
    await cancelException(w.ops, id);
  });

  it("works on a published roster, which stays published; a locked roster is refused", async () => {
    const { id } = await ask(rP, { kind: "COVER", employeeId: w.emp.id, date: M(15), otherEmployeeId: w.emp2.id });
    await decideException(w.ops2, id, "APPROVE");
    expect(await cell(rP, w.emp2.id, M(15))).toMatchObject({ shiftDefinitionId: D });
    expect((await db.roster.findUniqueOrThrow({ where: { id: rP } })).status).toBe("PUBLISHED");
    await expect(ask(rL, { kind: "COVER", employeeId: w.emp.id, date: M(22), otherEmployeeId: w.emp2.id })).rejects.toThrow(/locked/);
  });

  it("refuses dates outside the roster and a missing reason", async () => {
    await expect(ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(15), otherEmployeeId: w.emp2.id })).rejects.toThrow(/covers/);
    await expect(ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id, reason: "  " })).rejects.toThrow();
  });

  it("changes nothing about attendance, deployments or pay", async () => {
    const before = [await db.workRegister.count({ where: { organizationId: w.t.org.id } }), await db.deployment.count({ where: { organizationId: w.t.org.id } }), await db.payrollRun.count({ where: { organizationId: w.t.org.id } })];
    const { id } = await ask(rP, { kind: "SWAP", employeeId: w.emp2.id, date: M(16), otherEmployeeId: w.emp2.id, otherDate: M(16) }).catch(() => ({ id: "" }));
    expect(id).toBe(""); // swapping a person with themselves is refused
    const { id: ok } = await ask(rP, { kind: "DOUBLE", employeeId: w.emp2.id, date: M(16), extraShiftDefinitionId: D });
    await decideException(w.ops2, ok, "APPROVE");
    const after = [await db.workRegister.count({ where: { organizationId: w.t.org.id } }), await db.deployment.count({ where: { organizationId: w.t.org.id } }), await db.payrollRun.count({ where: { organizationId: w.t.org.id } })];
    expect(after).toEqual(before);
  });

  it("another company cannot see, decide or cancel these requests", async () => {
    const other = await attendanceWorld(Y);
    await setRosterExceptionsEnabled(other.admin, true);
    const mine = await listExceptions(w.ops);
    expect(mine.length).toBeGreaterThan(0);
    expect(await listExceptions(other.ops)).toEqual([]);
    await expect(decideException(other.ops2, mine[0].id, "REJECT", "no")).rejects.toThrow(/not found/);
    await expect(cancelException(other.ops, mine[0].id)).rejects.toThrow(/not found/);
    await expect(ask(r1, { kind: "COVER", employeeId: w.emp.id, date: M(9), otherEmployeeId: w.emp2.id }, other.ops)).rejects.toThrow(/not found/);
    const admin2 = await attendanceActor(other.t.org.id, "COMPANY_ADMIN", other.tag, 2);
    await expect(previewException(admin2, mine[0].id)).resolves.toMatchObject({ ok: false });
  });
});
