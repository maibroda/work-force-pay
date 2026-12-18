import { describe, expect, it } from "vitest";
import { wageFloorLine } from "@/lib/bulk-onboarding/wage-floor-line";
import type { WageFloorSummary } from "@/lib/bulk-onboarding/validate";

/** The one line on an upload's page that says what the wage-floor check covered, so a guard it could not compare never looks like a pass (docs/plans/minimum-wage-onboarding-warning.md, section 3.5). */
const S = (o: Partial<WageFloorSummary> = {}): WageFloorSummary => ({ state: "ON", compared: 0, warned: 0, noRate: 0, components: 0, noRule: 0, existing: 0, left: 0, ...o });

describe("the coverage line", () => {
  it("says nothing when there is no summary (an upload checked before this check existed)", () => {
    expect(wageFloorLine(null)).toBeNull();
    expect(wageFloorLine(undefined)).toBeNull();
  });

  it("says why nothing was checked when the requirement is switched off or the company holds no rule", () => {
    expect(wageFloorLine(S({ state: "OFF" }))).toBe("Minimum wage: not checked, because this company has switched the requirement off.");
    expect(wageFloorLine(S({ state: "NO_RULE" }))).toBe("Minimum wage: not checked, because this company holds no minimum wage rule.");
  });

  it("counts what was compared and what was below, with singular and plural", () => {
    expect(wageFloorLine(S({ compared: 8, warned: 7 }))).toBe("Minimum wage: 8 guards compared with the floor, 7 below it.");
    expect(wageFloorLine(S({ compared: 1, warned: 1 }))).toBe("Minimum wage: 1 guard compared with the floor, 1 below it.");
    expect(wageFloorLine(S({ compared: 0, warned: 0 }))).toBe("Minimum wage: 0 guards compared with the floor, 0 below it.");
  });

  it("says plainly how many could not be compared, and why", () => {
    const line = wageFloorLine(S({ compared: 8, warned: 7, noRate: 6, components: 2, noRule: 1, existing: 3, left: 1 }))!;
    expect(line).toContain("6 guards could not be compared because no contract rate is held yet for their client and grade");
    expect(line).toContain("the pay-run warning checks them at the first payroll");
    expect(line).toContain("2 guards were not checked because the rule names the pay components that count");
    expect(line).toContain("1 guard has no minimum wage rule in force on the day judged");
    expect(line).toContain("3 guards are already in the company and were skipped");
    expect(line).toContain("1 guard has left and was skipped");
  });

  it("leaves out every part that is zero", () => {
    const line = wageFloorLine(S({ compared: 2, warned: 0 }))!;
    expect(line).not.toMatch(/could not|not checked|skipped|no minimum wage rule in force/);
  });
});
