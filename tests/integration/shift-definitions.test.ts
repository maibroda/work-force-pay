import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createShiftDefinition, listShiftDefinitions, setShiftDefinitionActive, updateShiftDefinition } from "@/server/services/shift-definitions";
import { attendanceActor } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/** D3 slice 1: shift definitions are a company's own list; they never change pay. Invented data only. */
describe("shift definitions", () => {
  let orgId: string;
  let ops: Awaited<ReturnType<typeof attendanceActor>>;
  let admin: typeof ops;
  let auditor: typeof ops;
  let payroll: typeof ops;
  let employee: typeof ops;
  const day = { code: "D12", name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

  beforeAll(async () => {
    const t = await isolatedOrg();
    orgId = t.org.id;
    const tag = uid();
    ops = await attendanceActor(orgId, "OPERATIONS", tag);
    admin = await attendanceActor(orgId, "COMPANY_ADMIN", tag);
    auditor = await attendanceActor(orgId, "AUDITOR", tag);
    payroll = await attendanceActor(orgId, "PAYROLL_ADMIN", tag);
    employee = await attendanceActor(orgId, "EMPLOYEE", tag);
  });

  it("starts empty: a company has no shifts until it adds them", async () => {
    expect(await listShiftDefinitions(ops)).toEqual([]);
  });

  it("Operations adds a day shift, a night shift across midnight and a 24-hour double", async () => {
    const d = await createShiftDefinition(ops, day);
    expect(d).toMatchObject({ code: "D12", name: "12-hour Day", startMinute: 420, endMinute: 1140, unpaidBreakMinutes: 60, isNight: false, active: true });
    const n = await createShiftDefinition(ops, { code: "n12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true });
    expect(n.code).toBe("N12");
    await createShiftDefinition(admin, { code: "X24", name: "24-hour double", start: "07:00", end: "07:00", unpaidBreakMinutes: 120, isNight: false });
    const all = await listShiftDefinitions(ops);
    expect(all.map((s) => s.code)).toEqual(["D12", "N12", "X24"]);
    const x24 = all.find((s) => s.code === "X24")!;
    expect(x24).toMatchObject({ crossesMidnight: true, lengthMinutes: 1440, paidMinutes: 1320 });
    expect(all.find((s) => s.code === "D12")).toMatchObject({ crossesMidnight: false, lengthMinutes: 720, paidMinutes: 660 });
  });

  it("refuses a repeated code (in any letter case) and a shift that cannot be right", async () => {
    await expect(createShiftDefinition(ops, { ...day, code: "d12" })).rejects.toThrow(/already/i);
    await expect(createShiftDefinition(ops, { ...day, code: "BAD", unpaidBreakMinutes: 720 })).rejects.toThrow(/shorter/i);
    await expect(createShiftDefinition(ops, { ...day, code: "BAD2", start: "7am" })).rejects.toThrow(/start/i);
  });

  it("changes a shift's name, times, break and night flag, but never its code", async () => {
    const [d] = (await listShiftDefinitions(ops)).filter((s) => s.code === "D12");
    const u = await updateShiftDefinition(ops, d.id, { name: "Day (12h)", start: "06:00", end: "18:00", unpaidBreakMinutes: 30, isNight: false });
    expect(u).toMatchObject({ code: "D12", name: "Day (12h)", startMinute: 360, endMinute: 1080, unpaidBreakMinutes: 30 });
  });

  it("retires a shift instead of deleting it, and can bring it back", async () => {
    const n = (await listShiftDefinitions(ops)).find((s) => s.code === "N12")!;
    await setShiftDefinitionActive(ops, n.id, false);
    expect((await listShiftDefinitions(ops, { activeOnly: true })).map((s) => s.code)).not.toContain("N12");
    expect((await listShiftDefinitions(ops)).map((s) => s.code)).toContain("N12"); // still listed, with the status
    await setShiftDefinitionActive(ops, n.id, true);
    expect((await listShiftDefinitions(ops, { activeOnly: true })).map((s) => s.code)).toContain("N12");
  });

  it("is audited: who, what, and the fields changed", async () => {
    const rows = await db.auditLog.findMany({ where: { organizationId: orgId, entity: "ShiftDefinition" }, orderBy: { createdAt: "asc" } });
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["SHIFT_DEFINITION_CREATED", "SHIFT_DEFINITION_UPDATED", "SHIFT_DEFINITION_RETIRED", "SHIFT_DEFINITION_REACTIVATED"]));
    expect(actions.filter((a) => a === "SHIFT_DEFINITION_CREATED")).toHaveLength(3);
  });

  it("is open to read for those who see operations, and to change only for those who manage it", async () => {
    expect((await listShiftDefinitions(auditor)).length).toBeGreaterThan(0);
    expect((await listShiftDefinitions(payroll)).length).toBeGreaterThan(0);
    await expect(listShiftDefinitions(employee)).rejects.toThrow(/permission/i);
    const d = (await listShiftDefinitions(ops))[0];
    for (const who of [auditor, payroll, employee]) {
      await expect(createShiftDefinition(who, { ...day, code: "NOPE" })).rejects.toThrow(/permission/i);
      await expect(updateShiftDefinition(who, d.id, { name: "x" })).rejects.toThrow(/permission/i);
      await expect(setShiftDefinitionActive(who, d.id, false)).rejects.toThrow(/permission/i);
    }
  });

  it("is invisible and untouchable to another company, and the same code is free there", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    expect(await listShiftDefinitions(other)).toEqual([]);
    const mine = (await listShiftDefinitions(ops))[0];
    await expect(updateShiftDefinition(other, mine.id, { name: "Hijack" })).rejects.toThrow(/not found/i);
    await expect(setShiftDefinitionActive(other, mine.id, false)).rejects.toThrow(/not found/i);
    const theirs = await createShiftDefinition(other, day); // "D12" is free in their company
    expect(theirs.code).toBe("D12");
    expect(theirs.organizationId).toBe(t2.org.id);
    expect((await listShiftDefinitions(ops)).filter((s) => s.code === "D12")).toHaveLength(1);
  });
});
