import { describe, expect, it } from "vitest";
import { mulPct, pctToRate, toKobo } from "@/lib/money-exact";
import {
  checkMinimumWageRule,
  countedPayKobo,
  floorFor,
  isBelowFloor,
  minimumWageFingerprint,
  ruleInForceOn,
  signingProblems,
  type MinimumWageRuleInput,
} from "@/lib/minimum-wage";

/**
 * Bulk onboarding 3b, slice 1b-A (docs/plans/minimum-wage-verified-gate.md). The statutory minimum wage as DATA: what the rule says, what makes two copies of it the same (so HR and Finance
 * sign exactly one thing), which floor applies to a person, and exact kobo arithmetic against it. Pure: no database. Every figure here is invented, except that the provisional 70,000 a month
 * from 19 July 2024 is the founder's own (2026-12-10); nothing in the code knows that figure.
 */
const base = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "2024.1",
  effectiveFrom: "2024-07-19",
  jurisdiction: "Federal Republic of Nigeria",
  monthlyAmount: "70000",
  stateAmounts: [],
  countedComponents: [],
  componentsConfirmed: true,
  categories: [],
  exemptionsNote: "",
  ...over,
});

describe("what makes two copies of the rule the same (the fingerprint HR and Finance sign)", () => {
  it("is a sha-256 hex string, and the same rule gives the same one every time", () => {
    expect(minimumWageFingerprint(base())).toMatch(/^[0-9a-f]{64}$/);
    expect(minimumWageFingerprint(base())).toBe(minimumWageFingerprint(base()));
  });
  it("does not depend on how an amount is typed, on the order of lists, on state spelling or on spaces in the note", () => {
    const a = base({ monthlyAmount: "70000", stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }, { state: "Kano", monthlyAmount: "72000.50" }], countedComponents: ["BASIC", "HOUSING"], categories: ["GUARD", "CLEANER"], exemptionsNote: "Apprentices are exempt." });
    const b = base({ monthlyAmount: "70000.00", stateAmounts: [{ state: "kano", monthlyAmount: "72000.5" }, { state: " LAGOS ", monthlyAmount: "85000.00" }], countedComponents: ["housing", "basic"], categories: ["cleaner", "guard"], exemptionsNote: "  Apprentices   are exempt. " });
    expect(minimumWageFingerprint(a)).toBe(minimumWageFingerprint(b));
  });
  it("changes when anything that decides what the rule does changes", () => {
    const f = minimumWageFingerprint(base());
    const changed = [
      base({ version: "2024.2" }),
      base({ effectiveFrom: "2024-07-20" }),
      base({ jurisdiction: "Lagos State" }),
      base({ monthlyAmount: "70000.01" }),
      base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }] }),
      base({ countedComponents: ["BASIC"] }),
      base({ componentsConfirmed: false }),
      base({ categories: ["GUARD"] }),
      base({ exemptionsNote: "Companies under 25 workers are exempt." }),
    ];
    for (const c of changed) expect(minimumWageFingerprint(c)).not.toBe(f);
    expect(new Set(changed.map(minimumWageFingerprint)).size).toBe(changed.length);
  });
  it("a different state amount, or the same amount for a different state, is a different rule", () => {
    const a = base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }] });
    expect(minimumWageFingerprint(a)).not.toBe(minimumWageFingerprint(base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85001" }] })));
    expect(minimumWageFingerprint(a)).not.toBe(minimumWageFingerprint(base({ stateAmounts: [{ state: "Kano", monthlyAmount: "85000" }] })));
  });
});

describe("a rule that can be saved", () => {
  it("the founder's provisional rule is valid", () => {
    expect(checkMinimumWageRule(base())).toEqual([]);
  });
  it("needs a version, a real start date and a jurisdiction", () => {
    expect(checkMinimumWageRule(base({ version: " " })).join(" ")).toMatch(/version/i);
    expect(checkMinimumWageRule(base({ effectiveFrom: "19/07/2024" })).join(" ")).toMatch(/start date/i);
    expect(checkMinimumWageRule(base({ effectiveFrom: "2024-02-30" })).join(" ")).toMatch(/start date/i);
    expect(checkMinimumWageRule(base({ jurisdiction: "" })).join(" ")).toMatch(/jurisdiction/i);
  });
  it("needs an amount above zero, in naira and whole kobo (never part of a kobo)", () => {
    for (const bad of ["0", "-1", "", "abc", "70000.001", "7e4"]) expect(checkMinimumWageRule(base({ monthlyAmount: bad })).join(" "), bad).toMatch(/amount/i);
    expect(checkMinimumWageRule(base({ monthlyAmount: "70000.99" }))).toEqual([]);
  });
  it("state amounts must be real states, listed once, with an amount above zero", () => {
    expect(checkMinimumWageRule(base({ stateAmounts: [{ state: "Atlantis", monthlyAmount: "80000" }] })).join(" ")).toMatch(/Atlantis/);
    expect(checkMinimumWageRule(base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "80000" }, { state: "lagos", monthlyAmount: "90000" }] })).join(" ")).toMatch(/more than once/i);
    expect(checkMinimumWageRule(base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "0" }] })).join(" ")).toMatch(/Lagos/);
    expect(checkMinimumWageRule(base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "80000" }] }))).toEqual([]);
  });
  it("pay components are named once each, and the exemptions note is not an essay", () => {
    expect(checkMinimumWageRule(base({ countedComponents: ["BASIC", "basic"] })).join(" ")).toMatch(/more than once/i);
    expect(checkMinimumWageRule(base({ countedComponents: ["BASIC", " "] })).join(" ")).toMatch(/component/i);
    expect(checkMinimumWageRule(base({ exemptionsNote: "x".repeat(501) })).join(" ")).toMatch(/exemptions note/i);
  });
});

describe("a rule that can be signed (the founder's answer: not until the components are confirmed)", () => {
  it("an unconfirmed component list blocks signing, whether it is empty (the whole gross) or not", () => {
    expect(signingProblems(base({ componentsConfirmed: false })).join(" ")).toMatch(/components/i);
    expect(signingProblems(base({ componentsConfirmed: false, countedComponents: ["BASIC"] })).join(" ")).toMatch(/components/i);
  });
  it("a confirmed rule with an empty list means the whole gross counts, and can be signed", () => {
    expect(signingProblems(base({ componentsConfirmed: true, countedComponents: [] }))).toEqual([]);
  });
  it("an invalid rule cannot be signed either, and its problems come first", () => {
    expect(signingProblems(base({ monthlyAmount: "0", componentsConfirmed: false }))[0]).toMatch(/amount/i);
  });
});

describe("which floor applies to a person", () => {
  const rule = base({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }], categories: [] });
  it("the national amount, as exact kobo", () => {
    expect(floorFor(rule, {})).toEqual({ applies: true, kobo: toKobo("70000"), source: "NATIONAL" });
    expect(floorFor(rule, { state: "Kano" })).toEqual({ applies: true, kobo: 7_000_000, source: "NATIONAL" });
  });
  it("a state override wins for that site's state, whatever the spelling", () => {
    expect(floorFor(rule, { state: "Lagos" })).toEqual({ applies: true, kobo: 8_500_000, source: "STATE" });
    expect(floorFor(rule, { state: " lagos " })).toMatchObject({ source: "STATE", kobo: 8_500_000 });
  });
  it("an unrecognised or missing state falls back to the national amount", () => {
    expect(floorFor(rule, { state: "Nowhere" })).toMatchObject({ source: "NATIONAL" });
    expect(floorFor(rule, { state: null })).toMatchObject({ source: "NATIONAL" });
  });
  it("a rule limited to some categories does not apply to the others (blank means everyone)", () => {
    const limited = base({ categories: ["GUARD", "CLEANER"] });
    expect(floorFor(limited, { category: "guard" }).applies).toBe(true);
    expect(floorFor(limited, { category: "DRIVER" }).applies).toBe(false);
    expect(floorFor(limited, {}).applies).toBe(false);
    expect(floorFor(base(), { category: "DRIVER" }).applies).toBe(true);
  });
});

describe("pay that counts towards the floor, in exact kobo", () => {
  const parts = [{ code: "BASIC", kobo: toKobo("40000.10") }, { code: "HOUSING", kobo: toKobo("15000.20") }, { code: "TRANSPORT", kobo: toKobo("9999.69") }];
  it("an empty list means the whole gross counts", () => {
    expect(countedPayKobo(parts, [])).toBe(6_499_999);
  });
  it("only the listed components count, however the codes are written", () => {
    expect(countedPayKobo(parts, ["basic", "HOUSING"])).toBe(5_500_030);
    expect(countedPayKobo(parts, ["BASIC"])).toBe(4_000_010);
  });
  it("a listed code the person's pay does not have counts for nothing", () => {
    expect(countedPayKobo(parts, ["MEAL"])).toBe(0);
  });
});

describe("pay against the floor (the founder's example: 70% of a rate under 100,000 is under 70,000)", () => {
  const floor = toKobo("70000");
  it("a rate of 95,000.00 at a 70% operative share pays 66,500.00, which is below", () => {
    const pay = mulPct(toKobo("95000"), pctToRate(70));
    expect(pay).toBe(6_650_000);
    expect(isBelowFloor(pay, floor)).toBe(true);
  });
  it("a rate of 100,000.00 at 70% pays exactly the floor, which is not below it", () => {
    const pay = mulPct(toKobo("100000"), pctToRate(70));
    expect(pay).toBe(7_000_000);
    expect(isBelowFloor(pay, floor)).toBe(false);
  });
  it("one kobo under is below, one kobo over is not", () => {
    expect(isBelowFloor(toKobo("69999.99"), floor)).toBe(true);
    expect(isBelowFloor(toKobo("70000.01"), floor)).toBe(false);
  });
});

describe("which version of the rule is in force on a date", () => {
  const v1 = { id: "v1", effectiveFrom: "2024-07-19", effectiveTo: "2026-06-30" };
  const v2 = { id: "v2", effectiveFrom: "2026-07-01", effectiveTo: null };
  it("the version whose dates include the day, the last day included", () => {
    expect(ruleInForceOn([v1, v2], "2024-07-19")?.id).toBe("v1");
    expect(ruleInForceOn([v1, v2], "2026-06-30")?.id).toBe("v1");
    expect(ruleInForceOn([v1, v2], "2026-07-01")?.id).toBe("v2");
    expect(ruleInForceOn([v2, v1], "2030-01-01")?.id).toBe("v2");
  });
  it("nothing before the first version starts, or after the last one ended", () => {
    expect(ruleInForceOn([v1, v2], "2024-07-18")).toBeNull();
    expect(ruleInForceOn([v1], "2026-07-01")).toBeNull();
    expect(ruleInForceOn([], "2026-07-01")).toBeNull();
  });
  it("if two overlap, the one that started later wins (as the pay run picks its other rules)", () => {
    const overlap = { id: "o", effectiveFrom: "2026-01-01", effectiveTo: null };
    expect(ruleInForceOn([v1, overlap], "2026-03-01")?.id).toBe("o");
  });
});
