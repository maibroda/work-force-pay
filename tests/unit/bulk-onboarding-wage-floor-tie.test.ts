import { describe, expect, it } from "vitest";
import { toKobo } from "@/lib/money-exact";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { wageFloorCheck, type WageFloorData, type WageFloorGuard, type WageFloorRateRow } from "@/lib/bulk-onboarding/wage-floor";

/**
 * docs/plans/unordered-reads-fixes.md (answer 1): the onboarding wage warning must judge the SAME rate the pay run pays. When two contract rates for one client and grade start on the same day,
 * the pay run uses the one entered last; this warning used to use the lower amount. Invented figures: the floor is 70,000.00 a month and the share 70%, so a rate of 100,000.00 pays exactly
 * 70,000.00 (not below) and 95,000.00 pays 66,500.00 (below).
 */
const RULE: MinimumWageRuleInput = { version: "T1", effectiveFrom: "2024-07-19", jurisdiction: "Test", monthlyAmount: "70000.00", stateAmounts: [], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "" };
const rate = (agreed: string, enteredAt: string, id: string): WageFloorRateRow => ({ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo(agreed), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null, enteredAt, id });
const data = (rates: WageFloorRateRow[]): WageFloorData => ({ rules: [{ effectiveFrom: "2024-07-19", effectiveTo: null, rule: RULE, verified: true }], rates, categoryCodes: new Map([["guard", "GUARD"]]) });
const GUARD: WageFloorGuard = { clientCode: "LBP", siteCode: "LBP-HQ", siteState: "Ogun", grade: "Guard", status: "Active", deploymentDate: "2026-02-01", exitDate: "", today: "2026-12-17", existingPerson: false, grossOverride: null };

describe("the onboarding warning on two contract rates that start the same day", () => {
  it("judges the rate entered last, even when it is the higher one (95,000.00 entered first, 100,000.00 entered later: no warning), in either order", () => {
    const low = rate("95000.00", "2026-11-01T08:00:00.000Z", "r1");
    const high = rate("100000.00", "2026-11-05T08:00:00.000Z", "r2");
    expect(wageFloorCheck(GUARD, data([low, high]))).toEqual({ kind: "PASSED" });
    expect(wageFloorCheck(GUARD, data([high, low]))).toEqual({ kind: "PASSED" });
  });

  it("and warns when the rate entered last is the lower one, in either order", () => {
    const high = rate("100000.00", "2026-11-01T08:00:00.000Z", "r1");
    const low = rate("95000.00", "2026-11-05T08:00:00.000Z", "r2");
    for (const rows of [[high, low], [low, high]]) {
      const r = wageFloorCheck(GUARD, data(rows));
      expect(r.kind).toBe("WARNING");
      if (r.kind === "WARNING") expect(r.message).toContain("NGN 66,500.00");
    }
  });
});
