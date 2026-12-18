import { describe, expect, it } from "vitest";
import { overridesFor } from "@/server/services/payroll";

/**
 * docs/plans/unordered-reads-fixes.md, part A: two salary overrides for one person and component that start on the same day. The one ENTERED LAST applies, whichever way round the database
 * returns them. Invented figures.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const o = (id: string, fixedAmount: number, createdAt: string, over: Record<string, unknown> = {}) => ({ id, employeeId: "e1", componentCode: "BASIC", calcType: "FIXED_AMOUNT", percentage: null, fixedAmount, reason: "test", effectiveFrom: day("2026-06-01"), createdAt: new Date(createdAt), ...over });
const run = (overrides: unknown[]) => overridesFor({ overrides } as never, "e1");

describe("two salary overrides that start on the same day", () => {
  const early = o("o-b-early", 100000, "2026-06-01T09:00:00Z");
  const late = o("o-a-late", 120000, "2026-06-01T11:00:00Z");

  it.each([[early, late], [late, early]])("the one entered last is used, whichever way round they arrive", (x, y) => {
    expect(run([x, y])).toEqual([{ componentCode: "BASIC", calcType: "FIXED_AMOUNT", percentage: null, fixedAmount: 120000, reason: "test" }]);
  });

  it("a later start still wins, and each component keeps its own newest override", () => {
    const rows = [o("a", 100000, "2026-12-01T09:00:00Z", { effectiveFrom: day("2026-01-01") }), o("b", 130000, "2026-02-01T09:00:00Z"), o("c", 5000, "2026-02-01T09:00:00Z", { componentCode: "HOUSING" })];
    const r = run(rows);
    expect(r.find((x) => x.componentCode === "BASIC")!.fixedAmount).toBe(130000);
    expect(r.find((x) => x.componentCode === "HOUSING")!.fixedAmount).toBe(5000);
    expect(r).toHaveLength(2);
  });
});
