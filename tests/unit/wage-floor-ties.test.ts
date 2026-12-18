import { describe, expect, it } from "vitest";
import { toKobo } from "@/lib/money-exact";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { wageFloorCheck, type WageFloorData, type WageFloorGuard, type WageFloorRateRow } from "@/lib/bulk-onboarding/wage-floor";

/**
 * docs/plans/unordered-reads-fixes.md, part A: the onboarding wage-floor warning judges the rate payroll would pay. When two contract rates for a client and grade start on the same day, the one
 * ENTERED LAST applies (it used the LOWER one before, so it could warn about a rate payroll does not use, or stay silent about the one it does). Invented figures: floor 70,000.00, share 70%.
 */
const RULE: MinimumWageRuleInput = { version: "T1", effectiveFrom: "2024-07-19", jurisdiction: "Test", monthlyAmount: "70000.00", stateAmounts: [], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "" };
const rate = (id: string, naira: string, enteredAt: string): WageFloorRateRow => ({ id, enteredAt, clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo(naira), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null });
const data = (rates: WageFloorRateRow[]): WageFloorData => ({ rules: [{ effectiveFrom: "2024-07-19", effectiveTo: null, rule: RULE, verified: true }], rates, categoryCodes: new Map([["guard", "GUARD"]]) });
const guard: WageFloorGuard = { clientCode: "LBP", siteCode: "LBP-HQ", siteState: "Ogun", grade: "Guard", status: "Active", deploymentDate: "2026-02-01", exitDate: "", today: "2026-12-17", existingPerson: false, grossOverride: null };

describe("the wage-floor warning and two contract rates that start on the same day", () => {
  const low = rate("r-z-low", "95000.00", "2026-01-01T09:00:00Z"); // 95,000 x 70% = 66,500: below the floor
  const high = rate("r-a-high", "110000.00", "2026-01-01T11:00:00Z"); // entered last: 110,000 x 70% = 77,000: not below

  it.each([[[low, high]], [[high, low]]])("judges the rate entered last (77,000.00, no warning), whichever way round the rates arrive", (rates) => {
    expect(wageFloorCheck(guard, data(rates))).toEqual({ kind: "PASSED" });
  });

  it("warns on the rate entered last when that one is the low one (66,500.00)", () => {
    const earlyHigh = rate("r-z-high", "110000.00", "2026-01-01T09:00:00Z");
    const lateLow = rate("r-a-low", "95000.00", "2026-01-01T11:00:00Z");
    for (const rates of [[earlyHigh, lateLow], [lateLow, earlyHigh]]) {
      const r = wageFloorCheck(guard, data(rates));
      expect(r.kind).toBe("WARNING");
      if (r.kind === "WARNING") expect(r.message).toContain("NGN 66,500.00");
    }
  });
});
