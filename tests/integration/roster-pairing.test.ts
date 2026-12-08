import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createShiftDefinition, setShiftDefinitionActive } from "@/server/services/shift-definitions";
import { createRoster, publishRoster, setRosterEntry } from "@/server/services/rosters";
import { checkRoster } from "@/server/services/roster-checks";
import { addPairingRule, listPairingRules, removePairingRule } from "@/server/services/roster-pairing";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee } from "@/server/services/operations";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * D3 slice 3c: pairing rules ("if a person with this characteristic is on a shift, the same shift needs at least N other people") and the pairing warnings on
 * rosters. Warnings only: nothing is blocked, nothing is paid. 2089-03-07 is a Monday (1 March 2089 is a Tuesday). Invented data only.
 */
const Y = 2088;
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`; // M(7) is a Monday
const shiftBase = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

describe("pairing rules and pairing warnings", () => {
  let w: AttendanceWorld;
  let D: string;
  let N: string;
  let r1: string;
  let r2: string;
  let woman1: { id: string; employeeNumber: string };
  let woman2: { id: string; employeeNumber: string };
  let man1: { id: string };
  let man2: { id: string };
  let boss: { id: string };
  let pairingRuleId: string;

  const pairing = async (rosterId: string, who = w.ops) => (await checkRoster(who, rosterId)).pairing;
  const set = (rosterId: string, employeeId: string, date: string, shiftDefinitionId: string | null) => setRosterEntry(w.ops, rosterId, { employeeId, date, shiftDefinitionId });
  const alone = (extra: Partial<Parameters<typeof addPairingRule>[2]> = {}) => ({ label: "No woman alone on nights", shiftDefinitionId: N, who: "GENDER:FEMALE", minOthers: 1, others: null, ...extra });

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    D = (await createShiftDefinition(w.ops, { ...shiftBase, code: "D12" })).id;
    N = (await createShiftDefinition(w.ops, { ...shiftBase, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true })).id;
    r1 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Pair one", startDate: M(7), endDate: M(13) })).id;
    r2 = (await createRoster(w.ops, { beatId: w.beat.id, name: "Pair two", startDate: M(7), endDate: M(13) })).id;
    const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: w.t.org.id, name: `Pair PFA ${w.tag}`, createdBy: "Test" } });
    const person = async (n: string, gender: "MALE" | "FEMALE", categoryId: string) => {
      const e = await createEmployee(w.hr, {
        firstName: "Pair",
        lastName: `${n}${w.tag}`,
        employmentDate: `${Y - 1}-06-01`,
        categoryId,
        stateOfResidence: "Lagos",
        nhfContributes: true,
        taxId: `TIN${w.tag}${n}5678`,
        pfa: pfa.name,
        pensionPin: `PEN${w.tag}${n}77`,
        bankName: "GTBank",
        accountNumber: `73${String(Date.now()).slice(-7)}${n.length}`,
        accountName: `PAIR ${n} ${w.tag}`,
      });
      await db.employee.update({ where: { id: e.id }, data: { gender } });
      await deployEmployee(w.ops, { employeeId: e.id, beatId: w.beat.id, startDate: `${Y - 1}-07-01`, shift: "DAY" });
      return e;
    };
    woman1 = await person("W1", "FEMALE", w.t.guardId);
    woman2 = await person("W2", "FEMALE", w.t.guardId);
    man1 = await person("M1", "MALE", w.t.guardId);
    man2 = await person("M2", "MALE", w.t.guardId);
    boss = await person("S1", "MALE", w.t.officeId);
  });

  it("starts with no rules, offers the characteristics to choose from, and a roster has no pairing warnings", async () => {
    const before = await listPairingRules(w.ops, w.beat.id);
    expect(before.rules).toEqual([]);
    expect(before.choices.map((c) => c.value)).toEqual(expect.arrayContaining(["GENDER:FEMALE", "GENDER:MALE", `CATEGORY:${w.t.guardId}`, `CATEGORY:${w.t.officeId}`]));
    expect(before.shifts.map((s) => s.code).sort()).toEqual(["D12", "N12"]);
    await set(r1, woman1.id, M(7), N);
    expect(await pairing(r1)).toEqual([]);
  });

  it("adds a rule, lists it in words, and audits it with ids and field names only", async () => {
    const added = await addPairingRule(w.ops, w.beat.id, alone());
    pairingRuleId = added.id;
    const listed = await listPairingRules(w.ops, w.beat.id);
    expect(listed.rules).toEqual([{ id: added.id, label: "No woman alone on nights", shiftCode: "N12", shiftActive: true, who: "Gender: Female", minOthers: 1, others: null }]);
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "BEAT_PAIRING_RULE_ADDED", entityId: added.id } });
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows[0].newValue);
    expect(text).toContain(w.beat.id);
    expect(text).not.toMatch(/FEMALE|No woman alone/);
  });

  it("the worked example: fine with company, a warning alone, fine when two women are together, counting people over every roster", async () => {
    await set(r1, woman1.id, M(8), N); // Tuesday: a woman with two men
    await set(r1, man1.id, M(8), N);
    await set(r1, man2.id, M(8), N);
    await set(r1, woman1.id, M(9), N); // Wednesday: a woman alone
    await set(r1, woman1.id, M(10), N); // Thursday: two women together
    await set(r1, woman2.id, M(10), N);
    const out = await pairing(r1);
    const wednesday = out.filter((x) => x.date === M(9));
    expect(out.map((x) => x.date)).toEqual([M(7), M(9)]); // Monday: she is alone too (set in the first test)
    expect(wednesday[0]).toMatchObject({ shiftCode: "N12", ruleLabel: "No woman alone on nights", people: [{ employeeNumber: woman1.employeeNumber, employeeName: expect.stringContaining("Pair W1") }] });
    expect(wednesday[0].message).not.toMatch(/FEMALE|MALE/);
    // the same shift on the other roster of the site counts: a man added there on Wednesday ends the warning, on both rosters
    await set(r2, man1.id, M(9), N);
    expect((await pairing(r1)).map((x) => x.date)).toEqual([M(7)]);
    expect((await pairing(r2)).map((x) => x.date)).toEqual([M(7)]);
  });

  it("a rule for a kind of person: a woman needs a supervisor, and the others can be told apart from 'anyone'", async () => {
    await removePairingRule(w.ops, pairingRuleId);
    expect(await pairing(r1)).toEqual([]);
    await addPairingRule(w.ops, w.beat.id, { label: "Women need a supervisor", shiftDefinitionId: null, who: "GENDER:FEMALE", minOthers: 1, others: `CATEGORY:${w.t.officeId}` });
    const before = await pairing(r1);
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((x) => x.message.includes("of the kind the rule asks for"))).toBe(true);
    await set(r1, boss.id, M(8), N);
    expect((await pairing(r1)).some((x) => x.date === M(8))).toBe(false); // Tuesday now has a supervisor with her
    expect((await pairing(r1)).some((x) => x.date === M(9))).toBe(true); // Wednesday does not (a man is there, but not a supervisor)
  });

  it("refuses a rule that is not usable, and keeps nothing half-saved", async () => {
    const rules = async () => (await listPairingRules(w.ops, w.beat.id)).rules.length;
    const start = await rules();
    await expect(addPairingRule(w.ops, w.beat.id, alone({ label: "  " }))).rejects.toThrow(/label/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ minOthers: 0 }))).rejects.toThrow(/other people/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ who: "GENDER:ROBOT" }))).rejects.toThrow(/gender/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ who: "HEIGHT:tall" }))).rejects.toThrow(/who the rule is about/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ others: "nonsense" }))).rejects.toThrow(/kind of person/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ who: "CATEGORY:no-such-category" }))).rejects.toThrow(/category not found/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ shiftDefinitionId: "no-such-shift" }))).rejects.toThrow(/shift not found/i);
    const old = (await createShiftDefinition(w.ops, { ...shiftBase, code: "OLD1", name: "Old" })).id;
    await setShiftDefinitionActive(w.ops, old, false);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ shiftDefinitionId: old }))).rejects.toThrow(/retired/i);
    expect(await rules()).toBe(start);
  });

  it("allows at most 20 rules a site", async () => {
    const site = w.other.id;
    for (let i = 1; i <= 20; i++) await addPairingRule(w.ops, site, { label: `Rule ${i}`, shiftDefinitionId: null, who: "GENDER:FEMALE", minOthers: 1, others: null });
    await expect(addPairingRule(w.ops, site, { label: "One too many", shiftDefinitionId: null, who: "GENDER:FEMALE", minOthers: 1, others: null })).rejects.toThrow(/at most 20/i);
    expect(await db.beatPairingRule.count({ where: { beatId: site } })).toBe(20);
    expect(await db.beatPairingRule.count({ where: { beatId: w.beat.id } })).toBeGreaterThan(0); // the first site is untouched
  });

  it("only warns: the roster is still published, and the count recorded includes the pairing warnings", async () => {
    const pub = (await createRoster(w.ops, { beatId: w.beat.id, name: "Publish me", startDate: M(21), endDate: M(27) })).id;
    await removePairingRule(w.ops, (await listPairingRules(w.ops, w.beat.id)).rules[0].id);
    await addPairingRule(w.ops, w.beat.id, alone({ label: "Publish rule", shiftDefinitionId: null }));
    await set(pub, woman1.id, M(21), D); // alone on a day shift: any shift
    await set(pub, woman2.id, M(23), N); // alone on a night shift
    await set(pub, woman1.id, M(25), D); // together with a man: fine
    await set(pub, man1.id, M(25), D);
    const checked = await checkRoster(w.ops, pub);
    expect(checked.pairing.map((x) => x.date)).toEqual([M(21), M(23)]);
    const published = await publishRoster(w.ops, pub);
    expect(published.status).toBe("PUBLISHED");
    expect(published.warningCount).toBe(checked.warnings.length + checked.coverage.length + checked.pairing.length);
    expect(published.warningCount).toBeGreaterThanOrEqual(2);
  });

  it("is open to read for those who see operations and to change only for those who manage it", async () => {
    const rule = (await listPairingRules(w.ops, w.beat.id)).rules[0];
    expect((await listPairingRules(w.auditor, w.beat.id)).rules.length).toBeGreaterThan(0);
    expect(Array.isArray((await checkRoster(w.auditor, r1)).pairing)).toBe(true);
    const employee = await attendanceActor(w.t.org.id, "EMPLOYEE", uid());
    await expect(listPairingRules(employee, w.beat.id)).rejects.toThrow(/permission/i);
    await expect(checkRoster(employee, r1)).rejects.toThrow(/permission/i);
    for (const who of [w.auditor, w.payroll, w.fin]) {
      await expect(addPairingRule(who, w.beat.id, alone())).rejects.toThrow(/permission/i);
      await expect(removePairingRule(who, rule.id)).rejects.toThrow(/permission/i);
    }
    expect((await listPairingRules(w.ops, w.beat.id)).rules.some((r) => r.id === rule.id)).toBe(true);
  });

  it("is invisible and untouchable to another company, and cannot use another company's shift or category", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    const rule = (await listPairingRules(w.ops, w.beat.id)).rules[0];
    await expect(listPairingRules(other, w.beat.id)).rejects.toThrow(/not found/i);
    await expect(addPairingRule(other, w.beat.id, alone())).rejects.toThrow(/not found/i);
    await expect(removePairingRule(other, rule.id)).rejects.toThrow(/not found/i);
    await expect(checkRoster(other, r1)).rejects.toThrow(/not found/i);
    await expect(addPairingRule(w.ops, w.beat.id, alone({ who: `CATEGORY:${t2.guardId}` }))).rejects.toThrow(/category not found/i);
    const admin2 = await attendanceActor(t2.org.id, "COMPANY_ADMIN", uid());
    const foreign = (await createShiftDefinition(admin2, { ...shiftBase, code: "F12" })).id;
    await expect(addPairingRule(w.ops, w.beat.id, alone({ shiftDefinitionId: foreign }))).rejects.toThrow(/shift not found/i);
    expect((await listPairingRules(w.ops, w.beat.id)).rules.some((r) => r.id === rule.id)).toBe(true);
  });

  it("removing a rule is audited, and removes its warnings", async () => {
    const rule = (await listPairingRules(w.ops, w.beat.id)).rules[0];
    await removePairingRule(w.ops, rule.id);
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "BEAT_PAIRING_RULE_REMOVED", entityId: rule.id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].oldValue)).not.toMatch(/FEMALE/);
    expect(await db.beatPairingRule.count({ where: { id: rule.id } })).toBe(0);
    await expect(removePairingRule(w.ops, rule.id)).rejects.toThrow(/not found/i);
  });

  it("changes nothing about attendance, deployments or pay", async () => {
    const dep = await db.deployment.count({ where: { organizationId: w.t.org.id } });
    const work = await db.workRegister.count({ where: { organizationId: w.t.org.id } });
    const emp = await db.employee.count({ where: { organizationId: w.t.org.id } });
    await addPairingRule(w.ops, w.beat.id, alone({ label: "Last rule" }));
    await pairing(r1);
    expect(await db.deployment.count({ where: { organizationId: w.t.org.id } })).toBe(dep);
    expect(await db.workRegister.count({ where: { organizationId: w.t.org.id } })).toBe(work);
    expect(await db.employee.count({ where: { organizationId: w.t.org.id } })).toBe(emp);
  });
});
