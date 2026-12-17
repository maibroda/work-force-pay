import { describe, expect, it } from "vitest";
import { koboFromNaira, toKobo } from "@/lib/money-exact";
import { splitAgreedRate } from "@/lib/payroll/structure";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { operativePayKobo, wageFloorCheck, type WageFloorData, type WageFloorGuard } from "@/lib/bulk-onboarding/wage-floor";

/**
 * Bulk onboarding 3b-3, the wage-floor warning (docs/plans/minimum-wage-onboarding-warning.md). Pure: a guard's full-month pay (contract rate x operative share, or a personal gross) is compared
 * with the floor of the company's minimum wage rule for the site's state. Invented figures only: the floor is 70,000.00 a month, Lagos 85,000.00, the share 70%.
 */
const RULE = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "T1",
  effectiveFrom: "2024-07-19",
  jurisdiction: "Test",
  monthlyAmount: "70000.00",
  stateAmounts: [{ state: "Lagos", monthlyAmount: "85000.00" }],
  countedComponents: [],
  componentsConfirmed: true,
  categories: [],
  exemptionsNote: "",
  ...over,
});
const DATA = (o: { rule?: Partial<MinimumWageRuleInput>; verified?: boolean; rates?: WageFloorData["rates"]; effectiveTo?: string | null; extraRules?: WageFloorData["rules"] } = {}): WageFloorData => ({
  rules: [{ effectiveFrom: "2024-07-19", effectiveTo: o.effectiveTo ?? null, rule: RULE(o.rule), verified: o.verified ?? true }, ...(o.extraRules ?? [])],
  rates: o.rates ?? [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("95000.00"), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null }],
  categoryCodes: new Map([["guard", "GUARD"], ["supervisor", "SUP"]]),
});
const GUARD = (o: Partial<WageFloorGuard> = {}): WageFloorGuard => ({
  clientCode: "LBP", siteCode: "LBP-HQ", siteState: "Ogun", grade: "Guard", status: "Active", deploymentDate: "2026-02-01", exitDate: "", today: "2026-12-17", existingPerson: false, grossOverride: null, ...o,
});
const warn = (d: WageFloorData, g: WageFloorGuard) => {
  const r = wageFloorCheck(g, d);
  if (r.kind !== "WARNING") throw new Error(`expected a warning, got ${JSON.stringify(r)}`);
  return r.message;
};

describe("rate x share against the floor (golden cases)", () => {
  it("95,000.00 x 70% = 66,500.00 is 3,500.00 below 70,000.00", () => {
    const m = warn(DATA(), GUARD());
    expect(m).toContain("NGN 66,500.00");
    expect(m).toContain("NGN 3,500.00 below");
    expect(m).toContain("NGN 70,000.00");
  });

  it("100,000.00 x 70% = 70,000.00 is exactly the floor and is not below it", () => {
    const d = DATA({ rates: [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("100000.00"), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null }] });
    expect(wageFloorCheck(GUARD(), d)).toEqual({ kind: "PASSED" });
  });

  it("one kobo below the floor warns, with a shortfall of exactly one kobo", () => {
    // 99,999.99 x 70% = 69,999.9930 -> 69,999.99
    const d = DATA({ rates: [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("99999.99"), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null }] });
    expect(warn(d, GUARD())).toContain("NGN 0.01 below");
  });

  it("a Lagos site uses the state amount: 120,000.00 x 70% = 84,000.00 is 1,000.00 below 85,000.00", () => {
    const d = DATA({ rates: [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("120000.00"), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null }] });
    const m = warn(d, GUARD({ siteState: "Lagos" }));
    expect(m).toContain("NGN 1,000.00 below");
    expect(m).toContain("NGN 85,000.00");
    expect(m).toContain("in Lagos");
    expect(wageFloorCheck(GUARD({ siteState: "Ogun" }), d)).toEqual({ kind: "PASSED" }); // the national floor 70,000.00 is met
  });

  it("a rate with its own share uses it: 90,000.00 x 80% = 72,000.00 passes, x 70% = 63,000.00 warns", () => {
    const rate = (sharePct: string) => DATA({ rates: [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("90000.00"), sharePct, effectiveFrom: "2026-01-01", effectiveTo: null }] });
    expect(wageFloorCheck(GUARD(), rate("80"))).toEqual({ kind: "PASSED" });
    expect(warn(rate("70"), GUARD())).toContain("NGN 63,000.00");
  });

  it("rounds half up to the kobo, once, exactly as the payroll's split does: 70% of 50,002.45 is 35,001.72", () => {
    expect(operativePayKobo(toKobo("50002.45"), "70")).toBe(toKobo("35001.72"));
  });

  it("gives the same pay as the payroll's own split (splitAgreedRate) on awkward amounts", () => {
    for (const agreed of ["50002.45", "99999.99", "0.05", "123456.78", "70000.00", "1.00"]) {
      for (const share of ["70", "65.5", "82.25", "100"]) {
        const payroll = koboFromNaira(splitAgreedRate(Number(agreed), Number(share)).operativeGross, "pay");
        expect(operativePayKobo(toKobo(agreed), share), `${agreed} x ${share}%`).toBe(payroll);
      }
    }
  });
});

describe("a personal gross", () => {
  it("replaces rate x share, and the sentence says it is a personal gross override: 60,000.00 is 10,000.00 below", () => {
    const m = warn(DATA(), GUARD({ grossOverride: toKobo("60000.00") }));
    expect(m).toContain("NGN 60,000.00");
    expect(m).toContain("personal gross override");
    expect(m).toContain("NGN 10,000.00 below");
    expect(m).not.toContain("95,000.00");
  });

  it("a personal gross at or above the floor passes even when rate x share would warn", () => {
    expect(wageFloorCheck(GUARD({ grossOverride: toKobo("70000.00") }), DATA())).toEqual({ kind: "PASSED" });
  });

  it("is judged even when the company holds no contract rate yet", () => {
    expect(warn(DATA({ rates: [] }), GUARD({ grossOverride: toKobo("60000.00") }))).toContain("NGN 10,000.00 below");
  });
});

describe("who is skipped, and why", () => {
  it("a person already in the company is skipped (this workbook does not set their pay)", () => {
    expect(wageFloorCheck(GUARD({ existingPerson: true }), DATA())).toEqual({ kind: "SKIPPED", reason: "EXISTING_PERSON" });
  });

  it("an exited guard is skipped: by status, and by an exit date before the judged date", () => {
    expect(wageFloorCheck(GUARD({ status: "Exited" }), DATA())).toEqual({ kind: "SKIPPED", reason: "LEFT" });
    expect(wageFloorCheck(GUARD({ exitDate: "2026-06-30" }), DATA())).toEqual({ kind: "SKIPPED", reason: "LEFT" });
    expect(wageFloorCheck(GUARD({ exitDate: "2026-12-17" }), DATA()).kind).toBe("WARNING"); // leaves on the judged day: still on the books that day
  });

  it("no contract rate held for the client and grade is 'could not compare', not a pass", () => {
    expect(wageFloorCheck(GUARD({ clientCode: "OTHER" }), DATA())).toEqual({ kind: "SKIPPED", reason: "NO_RATE" });
    expect(wageFloorCheck(GUARD({ grade: "Supervisor" }), DATA())).toEqual({ kind: "SKIPPED", reason: "NO_RATE" });
  });

  it("a rule that lists counted components is not checked here", () => {
    expect(wageFloorCheck(GUARD(), DATA({ rule: { countedComponents: ["BASIC"] } }))).toEqual({ kind: "SKIPPED", reason: "COMPONENTS" });
  });

  it("a grade the rule does not cover passes without a pay comparison", () => {
    const d = DATA({ rule: { categories: ["SUP"] }, rates: [] });
    expect(wageFloorCheck(GUARD({ grade: "Guard" }), d)).toEqual({ kind: "PASSED" });
  });

  it("a rule covering only some grades still warns for a covered one", () => {
    const d = DATA({ rule: { categories: ["GUARD"] } });
    expect(wageFloorCheck(GUARD(), d).kind).toBe("WARNING");
  });

  it("no rule in force on the judged date is skipped", () => {
    expect(wageFloorCheck(GUARD({ deploymentDate: "2023-01-01", today: "2023-06-01" }), DATA())).toEqual({ kind: "SKIPPED", reason: "NO_RULE" });
  });
});

describe("which date decides the floor and the rate", () => {
  it("is the later of the deployment date and today: a guard deployed in 2023 is judged on today's rate and rule", () => {
    // the rate starts 2026-01-01, so a 2023 deployment date alone would find no rate; today (2026-12-17) finds it
    expect(wageFloorCheck(GUARD({ deploymentDate: "2023-03-01" }), DATA()).kind).toBe("WARNING");
  });

  it("a deployment in the future is judged on the rate and rule of that future day", () => {
    const d = DATA({
      effectiveTo: "2027-02-28",
      extraRules: [{ effectiveFrom: "2027-03-01", effectiveTo: null, rule: RULE({ version: "T2", monthlyAmount: "60000.00", stateAmounts: [] }), verified: true }],
    });
    expect(warn(d, GUARD({ deploymentDate: "2027-02-01" }))).toContain("(rule T1)");
    expect(wageFloorCheck(GUARD({ deploymentDate: "2027-03-01" }), d)).toEqual({ kind: "PASSED" }); // 66,500.00 against the later 60,000.00
  });

  it("uses the contract rate in force on that day: a rate that ended before it is not used, the latest start wins", () => {
    const d = DATA({
      rates: [
        { clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("200000.00"), sharePct: "70", effectiveFrom: "2020-01-01", effectiveTo: "2026-06-30" },
        { clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("95000.00"), sharePct: "70", effectiveFrom: "2026-07-01", effectiveTo: null },
        { clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("500000.00"), sharePct: "70", effectiveFrom: "2030-01-01", effectiveTo: null },
      ],
    });
    expect(warn(d, GUARD())).toContain("NGN 66,500.00");
  });

  it("matches the client and grade without regard to letter case", () => {
    expect(wageFloorCheck(GUARD({ clientCode: "lbp", grade: "GUARD" }), DATA()).kind).toBe("WARNING");
  });
});

describe("the sentence", () => {
  it("names the client, grade, site, how the pay is made, the shortfall, the rule version and that it is a warning only", () => {
    const m = warn(DATA(), GUARD());
    expect(m).toContain("client LBP");
    expect(m).toContain("grade Guard");
    expect(m).toContain("site LBP-HQ");
    expect(m).toContain("NGN 95,000.00 x 70%");
    expect(m).toContain("(rule T1)");
    expect(m).toContain("This is a warning only: nothing is posted or changed by it.");
  });

  it("says 'has not been verified' only when the rule is not signed", () => {
    expect(warn(DATA({ verified: false }), GUARD())).toContain("This figure has not been verified.");
    expect(warn(DATA({ verified: true }), GUARD())).not.toContain("not been verified");
  });

  it("shows the rule's exemptions note when there is one", () => {
    expect(warn(DATA({ rule: { exemptionsNote: "Apprentices are exempt." } }), GUARD())).toContain("Apprentices are exempt.");
    expect(warn(DATA(), GUARD())).not.toContain("exemptions");
  });

  it("holds no personal identifier: the message can only name what the guard object carries", () => {
    const g = { ...GUARD(), nin: "00000000001", accountNumber: "0100000001" } as WageFloorGuard;
    const m = warn(DATA(), g);
    expect(m).not.toContain("00000000001");
    expect(m).not.toContain("0100000001");
  });
});
