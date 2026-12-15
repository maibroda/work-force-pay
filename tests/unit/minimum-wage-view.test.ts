import { describe, expect, it } from "vitest";
import { checkMinimumWageRule, minimumWageFingerprint, signingProblems, type MinimumWageRuleInput } from "@/lib/minimum-wage";
import { describeMinimumWageRule, minimumWageFormToInput, parseStateAmounts, splitList } from "@/lib/minimum-wage-view";

/**
 * Bulk onboarding 3b, slice 1b-D2 (docs/plans/minimum-wage-1b-d-screens.md): what the bureau types into the entry form is read here, and what HR and Finance are shown before they sign is built here, so
 * both can be tested without a browser. All figures are invented, except the founder's provisional 70,000 a month from 19 July 2024.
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

describe("state amounts typed one per line", () => {
  it("reads 'State = amount' and 'State: amount', ignoring blank lines and spaces", () => {
    const r = parseStateAmounts("Lagos = 85000\n\n  Rivers: 80,000.50 \r\nFCT=₦90000");
    expect(r.problems).toEqual([]);
    expect(r.rows).toEqual([
      { state: "Lagos", monthlyAmount: "85000" },
      { state: "Rivers", monthlyAmount: "80000.50" },
      { state: "FCT", monthlyAmount: "90000" },
    ]);
  });
  it("is empty (and fine) when nothing is typed", () => {
    expect(parseStateAmounts("")).toEqual({ rows: [], problems: [] });
    expect(parseStateAmounts("  \n \n")).toEqual({ rows: [], problems: [] });
  });
  it("names the line number of every line it cannot read, and keeps reading the rest", () => {
    const r = parseStateAmounts("Lagos = 85000\nOgun 70000\nRivers =\n= 5000\nKano = abc\nEdo = 75000");
    expect(r.rows.map((x) => x.state)).toEqual(["Lagos", "Edo"]);
    expect(r.problems).toHaveLength(4);
    expect(r.problems[0]).toMatch(/line 2/i);
    expect(r.problems[1]).toMatch(/line 3/i);
    expect(r.problems[2]).toMatch(/line 4/i);
    expect(r.problems[3]).toMatch(/line 5/i);
  });
  it("does not guess: a doubled separator, a wrongly grouped comma or an amount with three decimals is a problem", () => {
    for (const bad of ["Lagos == 85000", "Lagos = 85,00", "Lagos = 85000.123", "Lagos = 85 000", "Lagos = -5"]) expect(parseStateAmounts(bad).problems, bad).toHaveLength(1);
  });
  it("leaves a duplicate or an unknown state to the rule check, which says so in words", () => {
    const dup = parseStateAmounts("Lagos = 85000\nlagos = 86000");
    expect(dup.problems).toEqual([]);
    expect(checkMinimumWageRule(base({ stateAmounts: dup.rows })).join(" ")).toMatch(/more than once/);
    const unknown = parseStateAmounts("Atlantis = 85000");
    expect(checkMinimumWageRule(base({ stateAmounts: unknown.rows })).join(" ")).toMatch(/not one of the 36 states/);
  });
});

describe("lists typed with commas or one per line", () => {
  it("splits, trims and drops empties, and keeps the order", () => {
    expect(splitList("BASIC, HOUSING,\n TRANSPORT ,, ")).toEqual(["BASIC", "HOUSING", "TRANSPORT"]);
    expect(splitList(undefined)).toEqual([]);
    expect(splitList("")).toEqual([]);
  });
});

describe("the entry form becomes a rule", () => {
  const typed = { version: "2024.1", effectiveFrom: "2024-07-19", monthlyAmount: "70,000", stateAmounts: "Lagos = 85000", countedComponents: "BASIC, HOUSING", componentsConfirmed: true, categories: "SECURITY", exemptionsNote: " Apprentices are exempt. " };

  it("builds the rule exactly as the pure code expects it, with the national jurisdiction as the default", () => {
    const r = minimumWageFormToInput(typed);
    expect(r.problems).toEqual([]);
    expect(r.input).toEqual({
      version: "2024.1",
      effectiveFrom: "2024-07-19",
      jurisdiction: "Federal Republic of Nigeria",
      monthlyAmount: "70000",
      stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }],
      countedComponents: ["BASIC", "HOUSING"],
      componentsConfirmed: true,
      categories: ["SECURITY"],
      exemptionsNote: "Apprentices are exempt.",
    });
    expect(checkMinimumWageRule(r.input!)).toEqual([]);
  });
  it("an unticked or missing confirmation is NOT confirmed (so it cannot be signed), whatever is typed in the components box", () => {
    for (const confirmed of [false, undefined, "false", "", "off"]) {
      const r = minimumWageFormToInput({ ...typed, componentsConfirmed: confirmed });
      expect(r.input?.componentsConfirmed, String(confirmed)).toBe(false);
      expect(signingProblems(r.input!).join(" ")).toMatch(/not been confirmed/);
    }
    expect(minimumWageFormToInput({ ...typed, componentsConfirmed: "true" }).input?.componentsConfirmed).toBe(true);
    expect(minimumWageFormToInput({ ...typed, componentsConfirmed: "on" }).input?.componentsConfirmed).toBe(true);
  });
  it("an empty components box with the box ticked means the whole gross counts, and is signable", () => {
    const r = minimumWageFormToInput({ ...typed, countedComponents: undefined, componentsConfirmed: true });
    expect(r.input?.countedComponents).toEqual([]);
    expect(signingProblems(r.input!)).toEqual([]);
  });
  it("reports unreadable state lines and gives no rule, so a half-read rule is never saved", () => {
    const r = minimumWageFormToInput({ ...typed, stateAmounts: "Lagos = 85000\nOgun 70000" });
    expect(r.input).toBeNull();
    expect(r.problems.join(" ")).toMatch(/line 2/i);
  });
  it("does not touch an amount it cannot read (the rule check says what is wrong), and never turns text into a number", () => {
    const r = minimumWageFormToInput({ ...typed, monthlyAmount: "seventy thousand" });
    expect(typeof r.input?.monthlyAmount).toBe("string");
    expect(checkMinimumWageRule(r.input!).join(" ")).toMatch(/monthly amount/i);
  });
  it("typing 70,000 or 70000.00 is the same rule as 70000 (the fingerprint does not move)", () => {
    const f = (m: string) => minimumWageFingerprint(minimumWageFormToInput({ ...typed, monthlyAmount: m, stateAmounts: undefined }).input!);
    expect(f("70,000")).toBe(f("70000"));
    expect(f("₦70,000.00")).toBe(f("70000"));
  });
});

describe("what HR and Finance see before they sign", () => {
  const full = base({
    monthlyAmount: "70000",
    stateAmounts: [
      { state: "lagos", monthlyAmount: "85000" },
      { state: "Abia", monthlyAmount: "72500.50" },
    ],
    countedComponents: ["BASIC", "HOUSING"],
    categories: ["SECURITY", "CLEANING"],
    exemptionsNote: "Apprentices and part-time students are exempt.",
  });
  const text = (r: MinimumWageRuleInput) => {
    const d = describeMinimumWageRule(r);
    return [...d.lines.flatMap((l) => [l.label, l.value]), ...d.states.flatMap((s) => [s.state, s.amount]), ...d.notices].join(" | ");
  };

  it("shows every field the signature covers: version, start date, jurisdiction, national amount, each state amount, components, whether they are confirmed, categories, the note and the start of the fingerprint", () => {
    const t = text(full);
    expect(t).toContain("2024.1");
    expect(t).toContain("19");
    expect(t).toContain("2024");
    expect(t).toContain("Federal Republic of Nigeria");
    expect(t).toMatch(/70,000\.00/);
    expect(t).toMatch(/85,000\.00/);
    expect(t).toMatch(/72,500\.50/);
    expect(t).toContain("BASIC");
    expect(t).toContain("HOUSING");
    expect(t).toMatch(/confirmed/i);
    expect(t).toContain("SECURITY");
    expect(t).toContain("CLEANING");
    expect(t).toContain("Apprentices and part-time students are exempt.");
    expect(t).toContain(minimumWageFingerprint(full).slice(0, 16));
  });
  it("lists the states by their proper names in alphabetical order", () => {
    expect(describeMinimumWageRule(full).states.map((s) => s.state)).toEqual(["Abia", "Lagos"]);
  });
  it("says 'the whole gross' when no component is listed, and 'everyone' when no category is listed, and 'none' for an empty note", () => {
    const t = text(base());
    expect(t).toMatch(/whole gross/i);
    expect(t).toMatch(/everyone/i);
    expect(t).toMatch(/none/i);
    expect(describeMinimumWageRule(base()).states).toEqual([]);
  });
  it("a rule whose components are not confirmed carries a plain 'cannot be signed yet' notice, and says why", () => {
    const d = describeMinimumWageRule(base({ componentsConfirmed: false }));
    expect(d.signable).toBe(false);
    expect(d.notices.join(" ")).toMatch(/cannot be signed yet/i);
    expect(d.notices.join(" ")).toMatch(/not been confirmed/i);
  });
  it("a confirmed rule is signable and carries no notice", () => {
    const d = describeMinimumWageRule(full);
    expect(d.signable).toBe(true);
    expect(d.notices).toEqual([]);
  });
  it("is always labelled as the pay floor, never as the PAYE low-earner exemption", () => {
    const d = describeMinimumWageRule(full);
    expect(d.title).toMatch(/minimum wage \(pay floor\)/i);
    expect(JSON.stringify(d)).not.toMatch(/exemption ceiling|low[- ]earner/i);
  });
  it("shows an amount it cannot read as it was typed, with a notice, so nobody signs a blank", () => {
    const d = describeMinimumWageRule(base({ monthlyAmount: "abc" }));
    expect(d.signable).toBe(false);
    expect(JSON.stringify(d)).toContain("abc");
  });
});
