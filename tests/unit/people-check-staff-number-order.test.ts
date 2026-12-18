import { describe, expect, it } from "vitest";
import { compareStaffNumbers } from "@/lib/payroll/people-check";

/**
 * docs/plans/payroll-precheck-duplicate-order.md: the one rule that decides which of two people with a shared detail comes first, so the People check and the pay run put
 * a duplicate finding on the same person. Staff numbers are compared by their numbers, not letter by letter.
 */
describe("compareStaffNumbers", () => {
  const sorted = (xs: string[]) => [...xs].sort(compareStaffNumbers);

  it("puts the lower number first, by number and not by letters: EMP-000004 before EMP-000010, EMP-9 before EMP-10", () => {
    expect(sorted(["EMP-000010", "EMP-000004"])).toEqual(["EMP-000004", "EMP-000010"]);
    expect(sorted(["EMP-10", "EMP-9", "EMP-100", "EMP-2"])).toEqual(["EMP-2", "EMP-9", "EMP-10", "EMP-100"]);
  });

  it("gives the same answer whichever way round they arrive", () => {
    expect(sorted(["EMP-000007", "EMP-000003", "EMP-000005"])).toEqual(sorted(["EMP-000005", "EMP-000007", "EMP-000003"]));
  });

  it("leaves an already sorted list alone and treats the same number as equal", () => {
    expect(sorted(["EMP-000001", "EMP-000002", "EMP-000003"])).toEqual(["EMP-000001", "EMP-000002", "EMP-000003"]);
    expect(compareStaffNumbers("EMP-000004", "EMP-000004")).toBe(0);
  });

  it("does not fail on numbers with different prefixes or no digits, and is consistent (a before b means b after a)", () => {
    const xs = ["SEC-12", "EMP-12", "ABC", "EMP-3"];
    expect(() => sorted(xs)).not.toThrow();
    for (const a of xs) for (const b of xs) expect(Math.sign(compareStaffNumbers(a, b)) + Math.sign(compareStaffNumbers(b, a))).toBe(0);
  });
});
