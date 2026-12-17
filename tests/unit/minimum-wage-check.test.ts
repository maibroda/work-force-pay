import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toKobo } from "@/lib/money-exact";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { minimumWageFinding, type MinimumWageCheckInput } from "@/lib/payroll/minimum-wage-check";

/**
 * The pay-run warning for pay below the statutory minimum wage (docs/plans/minimum-wage-pay-warning.md; the founder's four answers of 2026-12-17).
 * Pure: the figure comes from the rule it is given, never from the code. The figures here are invented test figures, not the law.
 */
const rule = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "T1", effectiveFrom: "2024-07-19", jurisdiction: "Federal Republic of Nigeria", monthlyAmount: "70000", stateAmounts: [], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "", ...over,
});
const input = (over: Partial<MinimumWageCheckInput> = {}): MinimumWageCheckInput => ({
  employeeId: "emp-1", label: "EMP-000001 Ada Test", rule: rule(), verified: true, category: "GUARD", rateKobo: toKobo("60000"), components: null, sites: [{ name: "Site A", state: "Lagos" }], ...over,
});

describe("pay below the floor", () => {
  it("a full-month rate below the floor gives one WARNING with the pay, the floor, the shortfall and the rule version", () => {
    const f = minimumWageFinding(input())!;
    expect(f).toMatchObject({ employeeId: "emp-1", category: "SALARY", severity: "WARNING", code: "BELOW_MINIMUM_WAGE" });
    for (const shown of ["EMP-000001 Ada Test", "60,000.00", "70,000.00", "10,000.00", "T1"]) expect(f.message, shown).toContain(shown);
    expect(f.message).toMatch(/warning only/i);
    expect(f.message).toMatch(/pay is not changed/i);
  });

  it("pay exactly at the floor is not below it, and one kobo under is", () => {
    expect(minimumWageFinding(input({ rateKobo: toKobo("70000") }))).toBeNull();
    expect(minimumWageFinding(input({ rateKobo: toKobo("70000.01") }))).toBeNull();
    const f = minimumWageFinding(input({ rateKobo: toKobo("69999.99") }))!;
    expect(f.message).toContain("0.01");
    expect(f.message).toContain("69,999.99");
  });

  it("the shortfall is exact to the kobo", () => {
    const f = minimumWageFinding(input({ rule: rule({ monthlyAmount: "70000.50" }), rateKobo: toKobo("12345.67") }))!;
    expect(f.message).toContain("57,654.83");
  });
});

describe("which floor applies", () => {
  it("a state amount replaces the national one, and the message names the state and the site", () => {
    const r = rule({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }] });
    const f = minimumWageFinding(input({ rule: r, rateKobo: toKobo("80000") }))!;
    expect(f.message).toContain("85,000.00");
    expect(f.message).toContain("Lagos");
    expect(f.message).toContain("Site A");
    // a site in a state with no amount uses the national floor
    expect(minimumWageFinding(input({ rule: r, rateKobo: toKobo("80000"), sites: [{ name: "Site B", state: "Kano" }] }))).toBeNull();
  });

  it("with sites in several states, the highest floor among them applies (the founder's answer 2)", () => {
    const r = rule({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }, { state: "Rivers", monthlyAmount: "90000" }] });
    const sites = [{ name: "Kano site", state: "Kano" }, { name: "Lagos site", state: "Lagos" }, { name: "Rivers site", state: "Rivers" }];
    const f = minimumWageFinding(input({ rule: r, rateKobo: toKobo("88000"), sites }))!;
    expect(f.message).toContain("90,000.00");
    expect(f.message).toContain("Rivers site");
    // the order the sites come in does not change the answer
    expect(minimumWageFinding(input({ rule: r, rateKobo: toKobo("88000"), sites: [...sites].reverse() }))!.message).toContain("90,000.00");
  });

  it("a person with no site (office staff) or a site with no state gets the national floor", () => {
    expect(minimumWageFinding(input({ sites: [] }))!.message).toContain("70,000.00");
    expect(minimumWageFinding(input({ sites: [{ name: "No state", state: null }] }))!.message).toContain("70,000.00");
  });

  it("a category the rule does not cover is skipped; an empty category list covers everyone", () => {
    const r = rule({ categories: ["OFFICE"] });
    expect(minimumWageFinding(input({ rule: r, category: "GUARD" }))).toBeNull();
    expect(minimumWageFinding(input({ rule: r, category: "office" }))).not.toBeNull(); // codes match whatever the case
    expect(minimumWageFinding(input({ rule: r, category: null }))).toBeNull();
    expect(minimumWageFinding(input({ rule: rule(), category: "GUARD" }))).not.toBeNull();
  });
});

describe("what counts as pay", () => {
  const comps = [{ code: "BASIC", kobo: toKobo("40000") }, { code: "HOUSING", kobo: toKobo("15000") }, { code: "TRANSPORT", kobo: toKobo("15000") }];

  it("the whole full-month rate counts when the rule lists no components", () => {
    expect(minimumWageFinding(input({ rateKobo: toKobo("70000"), components: comps }))).toBeNull();
  });

  it("only the listed components count when the rule lists some", () => {
    const r = rule({ countedComponents: ["basic", "HOUSING"] });
    // 40,000 + 15,000 = 55,000 counts, below 70,000, although the whole rate of 70,000 is not
    const f = minimumWageFinding(input({ rule: r, rateKobo: toKobo("70000"), components: comps }))!;
    expect(f.message).toContain("55,000.00");
    expect(f.message).toContain("15,000.00"); // the shortfall
    expect(minimumWageFinding(input({ rule: rule({ countedComponents: ["BASIC", "HOUSING", "TRANSPORT"] }), rateKobo: toKobo("70000"), components: comps }))).toBeNull();
  });

  it("a rule that lists components cannot be checked without them: it is refused loudly, never skipped quietly", () => {
    expect(() => minimumWageFinding(input({ rule: rule({ countedComponents: ["BASIC"] }), components: null }))).toThrow(/components/i);
  });
});

describe("the sentence", () => {
  it("shows the rule's exemptions note, so a person can judge an exemption the machine cannot", () => {
    const f = minimumWageFinding(input({ rule: rule({ exemptionsNote: "Part-time staff are exempt per the adviser's letter." }) }))!;
    expect(f.message).toContain("Part-time staff are exempt per the adviser's letter.");
    expect(minimumWageFinding(input())!.message).not.toMatch(/exemption/i);
  });

  it("says the figure has not been verified when it has not (the founder's answer 4), and says nothing of the kind when it has", () => {
    expect(minimumWageFinding(input({ verified: false }))!.message).toMatch(/has not been verified/i);
    expect(minimumWageFinding(input({ verified: true }))!.message).not.toMatch(/not been verified/i);
  });

  it("holds no figure and no float arithmetic in the file", () => {
    const src = readFileSync("src/lib/payroll/minimum-wage-check.ts", "utf8");
    expect(src).not.toMatch(/toFixed|parseFloat|Math\.round|Number\(/);
    expect(src).not.toMatch(/\b70000\b|\b70_000\b|\b70,000\b/);
  });
});
