import { describe, expect, it } from "vitest";
import { overridesForEmployee } from "@/lib/payroll/overrides";

/**
 * docs/plans/unordered-reads-fixes.md: which salary override applies to a person for a component. The newest start wins, one per component; on the same start date the override ENTERED last
 * wins (the founder's answer 1, 2026-12-18), so the answer never depends on the order the database returned the rows in. This was inside payroll.ts as `overridesFor`; it moved here unchanged
 * except for the tie-break, so it can be tested without a database.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const o = (id: string, employeeId: string, componentCode: string, from: string, entered: string, pct: number | null, fixed: number | null = null) => ({
  id, employeeId, componentCode, calcType: (fixed === null ? "PERCENTAGE" : "FIXED_AMOUNT") as "PERCENTAGE" | "FIXED_AMOUNT", percentage: pct, fixedAmount: fixed, reason: `reason ${id}`, effectiveFrom: day(from), createdAt: new Date(entered),
});

describe("the salary overrides that apply to one person", () => {
  it("keeps only that person's overrides, one per component, the newest start first", () => {
    const rows = [
      o("a", "e1", "BASIC", "2027-01-01", "2026-12-01T00:00:00Z", 50),
      o("b", "e1", "BASIC", "2027-03-01", "2026-12-02T00:00:00Z", 55),
      o("c", "e1", "HOUSING", "2027-01-01", "2026-12-03T00:00:00Z", 10),
      o("d", "e2", "BASIC", "2027-06-01", "2026-12-04T00:00:00Z", 99),
    ];
    const got = overridesForEmployee(rows, "e1");
    expect(got.map((x) => [x.componentCode, x.percentage])).toEqual([["BASIC", 55], ["HOUSING", 10]]);
  });

  it("on the same start date the override entered last wins, whichever way round the rows arrive (a correction of 55% entered after 50%)", () => {
    const first = o("a", "e1", "BASIC", "2027-03-01", "2027-02-20T08:00:00Z", 50);
    const correction = o("b", "e1", "BASIC", "2027-03-01", "2027-02-25T08:00:00Z", 55);
    expect(overridesForEmployee([first, correction], "e1")).toHaveLength(1);
    expect(overridesForEmployee([first, correction], "e1")[0].percentage).toBe(55);
    expect(overridesForEmployee([correction, first], "e1")[0].percentage).toBe(55);
  });

  it("a fixed amount tied on start date follows the same rule and keeps its amount and reason", () => {
    const first = o("a", "e1", "TRANSPORT", "2027-03-01", "2027-02-20T08:00:00Z", null, 15000);
    const correction = o("b", "e1", "TRANSPORT", "2027-03-01", "2027-02-25T08:00:00Z", null, 18000);
    expect(overridesForEmployee([correction, first], "e1")).toEqual([{ componentCode: "TRANSPORT", calcType: "FIXED_AMOUNT", percentage: null, fixedAmount: 18000, reason: "reason b" }]);
  });

  it("entered at the same moment as well: the higher id wins, in either order", () => {
    const a = o("id-1", "e1", "BASIC", "2027-03-01", "2027-02-20T08:00:00Z", 50);
    const b = o("id-2", "e1", "BASIC", "2027-03-01", "2027-02-20T08:00:00Z", 55);
    expect(overridesForEmployee([a, b], "e1")[0].percentage).toBe(55);
    expect(overridesForEmployee([b, a], "e1")[0].percentage).toBe(55);
  });

  it("a person with no overrides gets none", () => {
    expect(overridesForEmployee([o("a", "e2", "BASIC", "2027-01-01", "2026-12-01T00:00:00Z", 50)], "e1")).toEqual([]);
  });
});
