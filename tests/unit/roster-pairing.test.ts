import { describe, expect, it } from "vitest";
import { checkPairing, MAX_PAIRING_OTHERS, pairingChoiceKey, parsePairingChoice, validatePairingRule, type PairingEntry, type PairingRule, type PersonAttributes } from "@/lib/roster-pairing";

/**
 * D3 slice 3c: the pairing rule. "If a person with this characteristic is planned on a shift, the same shift that day must have at least N other people
 * (optionally of a given kind)". Pure functions: they only ever WARN. 2089-03-07 is a Monday. Invented data only.
 */
const D = { id: "shift-d", code: "D12", active: true };
const N = { id: "shift-n", code: "N12", active: true };
const OLD = { id: "shift-old", code: "OLD1", active: false };
const shifts = [D, N, OLD];
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`;

const woman: PersonAttributes = { GENDER: "FEMALE", CATEGORY: "cat-guard" };
const man: PersonAttributes = { GENDER: "MALE", CATEGORY: "cat-guard" };
const boss: PersonAttributes = { GENDER: "MALE", CATEGORY: "cat-sup" };
const trainee: PersonAttributes = { GENDER: "FEMALE", CATEGORY: "cat-trainee" };
const unknown: PersonAttributes = { GENDER: null, CATEGORY: "cat-guard" };
const people = new Map<string, PersonAttributes>([
  ["w1", woman],
  ["w2", woman],
  ["m1", man],
  ["m2", man],
  ["s1", boss],
  ["t1", trainee],
  ["u1", unknown],
]);

const rule = (over: Partial<PairingRule> = {}): PairingRule => ({ id: "r1", label: "No woman alone on nights", shiftDefinitionId: N.id, attribute: "GENDER", value: "FEMALE", minOthers: 1, otherAttribute: null, otherValue: null, ...over });
const on = (employeeId: string, date: string, shift: typeof D | typeof N | typeof OLD | null): PairingEntry => ({ employeeId, date, shiftDefinitionId: shift ? shift.id : null });
const run = (rules: PairingRule[], entries: PairingEntry[], more: Partial<Parameters<typeof checkPairing>[0]> = {}) => checkPairing({ from: M(7), to: M(13), rules, shifts, people, entries, ...more });

describe("the pairing rule: if a person with a characteristic is on a shift, others must be on it too", () => {
  it("the worked example: fine with company, a warning alone, fine when two women are together", () => {
    const entries = [
      on("w1", M(8), N), on("m1", M(8), N), on("m2", M(8), N), // Tuesday: a woman with two men
      on("w1", M(9), N), // Wednesday: a woman alone
      on("w1", M(10), N), on("w2", M(10), N), // Thursday: two women, each has another person
    ];
    const out = run([rule()], entries);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "PAIRING", date: M(9), shiftDefinitionId: N.id, shiftCode: "N12", ruleId: "r1", ruleLabel: "No woman alone on nights", employeeIds: ["w1"] });
    expect(out[0].message).toContain("No woman alone on nights");
    expect(out[0].message).toContain("N12");
  });

  it("never prints the characteristic's value in the warning", () => {
    const [w] = run([rule()], [on("w1", M(9), N)]);
    expect(w.message).not.toMatch(/FEMALE|MALE/);
  });

  it("with a kind of person required, every person who has not got one is named, and one warning covers the shift", () => {
    const needMan = rule({ otherAttribute: "GENDER", otherValue: "MALE" });
    const out = run([needMan], [on("w1", M(10), N), on("w2", M(10), N), on("m1", M(11), N), on("w1", M(11), N)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ date: M(10), employeeIds: ["w1", "w2"] });
    expect(out[0].message).toMatch(/of the kind the rule asks for/);
  });

  it("a category rule: a trainee needs a supervisor on the same shift", () => {
    const r = rule({ id: "r2", label: "Trainee needs a supervisor", shiftDefinitionId: null, attribute: "CATEGORY", value: "cat-trainee", otherAttribute: "CATEGORY", otherValue: "cat-sup" });
    expect(run([r], [on("t1", M(8), D), on("m1", M(8), D)])).toHaveLength(1);
    expect(run([r], [on("t1", M(8), D), on("s1", M(8), D)])).toEqual([]);
  });

  it("a rule for any shift is checked on every shift that has people, each on its own", () => {
    const r = rule({ shiftDefinitionId: null });
    const out = run([r], [on("w1", M(8), D), on("w2", M(8), N)]);
    expect(out.map((x) => x.shiftCode)).toEqual(["D12", "N12"]);
  });

  it("a rule for one shift says nothing about another", () => {
    expect(run([rule()], [on("w1", M(8), D)])).toEqual([]);
  });

  it("people on a different shift are not together: a woman on nights with a man on days is alone", () => {
    expect(run([rule()], [on("w1", M(8), N), on("m1", M(8), D)])).toHaveLength(1);
  });

  it("a person entered twice counts once, and never as their own company", () => {
    const out = run([rule()], [on("w1", M(8), N), on("w1", M(8), N)]);
    expect(out).toHaveLength(1);
    expect(out[0].employeeIds).toEqual(["w1"]);
  });

  it("a person with the characteristic unknown does not set the rule off, and counts as company for 'anyone'", () => {
    expect(run([rule()], [on("u1", M(8), N)])).toEqual([]);
    expect(run([rule()], [on("w1", M(8), N), on("u1", M(8), N)])).toEqual([]);
  });

  it("more than one other person can be needed", () => {
    const r = rule({ minOthers: 2 });
    expect(run([r], [on("w1", M(8), N), on("m1", M(8), N)])).toHaveLength(1);
    expect(run([r], [on("w1", M(8), N), on("m1", M(8), N), on("m2", M(8), N)])).toEqual([]);
  });

  it("ignores retired shifts, days off, days outside the roster and days outside the site's own dates", () => {
    expect(run([rule({ shiftDefinitionId: OLD.id })], [on("w1", M(8), OLD)])).toEqual([]);
    expect(run([rule({ shiftDefinitionId: null })], [on("w1", M(8), OLD)])).toEqual([]);
    expect(run([rule()], [on("w1", M(8), null)])).toEqual([]);
    expect(run([rule()], [on("w1", M(6), N), on("w1", M(14), N)])).toEqual([]);
    expect(run([rule()], [on("w1", M(8), N), on("w1", M(9), N)], { siteStart: M(9) })).toHaveLength(1);
    expect(run([rule()], [on("w1", M(8), N), on("w1", M(9), N)], { siteEnd: M(8) })).toHaveLength(1);
  });

  it("no rules, no warnings", () => {
    expect(run([], [on("w1", M(8), N)])).toEqual([]);
  });

  it("lists warnings by date, then shift, then rule label", () => {
    const a = rule({ id: "ra", label: "B rule", shiftDefinitionId: null });
    const b = rule({ id: "rb", label: "A rule", shiftDefinitionId: null });
    const out = run([a, b], [on("w1", M(9), N), on("w1", M(8), N), on("w1", M(8), D)]);
    expect(out.map((x) => `${x.date}|${x.shiftCode}|${x.ruleLabel}`)).toEqual([`${M(8)}|D12|A rule`, `${M(8)}|D12|B rule`, `${M(8)}|N12|A rule`, `${M(8)}|N12|B rule`, `${M(9)}|N12|A rule`, `${M(9)}|N12|B rule`]);
  });
});

describe("choosing a characteristic and checking a rule", () => {
  it("reads and writes a choice such as GENDER:FEMALE or CATEGORY:an-id", () => {
    expect(parsePairingChoice("GENDER:FEMALE")).toEqual({ attribute: "GENDER", value: "FEMALE" });
    expect(parsePairingChoice("CATEGORY:cl123")).toEqual({ attribute: "CATEGORY", value: "cl123" });
    expect(parsePairingChoice("CATEGORY:a:b")).toEqual({ attribute: "CATEGORY", value: "a:b" });
    for (const bad of ["", "GENDER", "GENDER:", "HEIGHT:tall", ":x", "gender:FEMALE"]) expect(parsePairingChoice(bad)).toBeNull();
    expect(pairingChoiceKey("GENDER", "MALE")).toBe("GENDER:MALE");
  });

  const ok = { label: "No woman alone on nights", attribute: "GENDER" as const, value: "FEMALE", minOthers: 1, otherAttribute: null, otherValue: null };
  it("accepts a good rule", () => {
    expect(validatePairingRule(ok)).toBeNull();
    expect(validatePairingRule({ ...ok, otherAttribute: "CATEGORY", otherValue: "cat-sup", minOthers: MAX_PAIRING_OTHERS })).toBeNull();
  });
  it("refuses a missing or over-long label, a bad count, an unknown characteristic or value, and half a second condition", () => {
    expect(validatePairingRule({ ...ok, label: "   " })).toMatch(/label/i);
    expect(validatePairingRule({ ...ok, label: "x".repeat(81) })).toMatch(/label/i);
    for (const n of [0, -1, 1.5, MAX_PAIRING_OTHERS + 1, NaN]) expect(validatePairingRule({ ...ok, minOthers: n })).toMatch(/other/i);
    expect(validatePairingRule({ ...ok, value: "OTHER" })).toMatch(/gender/i);
    expect(validatePairingRule({ ...ok, value: "" })).not.toBeNull();
    expect(validatePairingRule({ ...ok, attribute: "HEIGHT" as never })).not.toBeNull();
    expect(validatePairingRule({ ...ok, otherAttribute: "GENDER", otherValue: null })).not.toBeNull();
    expect(validatePairingRule({ ...ok, otherAttribute: null, otherValue: "MALE" })).not.toBeNull();
    expect(validatePairingRule({ ...ok, otherAttribute: "GENDER", otherValue: "ROBOT" })).toMatch(/gender/i);
  });
});
