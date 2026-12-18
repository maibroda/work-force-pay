import { describe, expect, it } from "vitest";
import { loadRateBook } from "@/server/services/rates";
import type { Tx } from "@/server/services/_base";

/**
 * docs/plans/unordered-reads-fixes.md, part A: two rates that start on the same day. The one ENTERED LAST applies (then the higher id), whichever way round the database returns them.
 * Stand-in database as in rates-pay-rate-precedence; every figure is INVENTED. Share 70%: an agreed rate of 110,000 gives an operative gross of 77,000.00, of 100,000 gives 70,000.00.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string) => new Date(iso);
const comp = (code: string, pct: number) => ({ code, name: code, calcType: "PERCENTAGE", percentage: pct, fixedAmount: null, formula: null, taxable: true, pensionable: true, employerCost: false, active: true });
const structure = (id: string, code: string, isDefault = false) => ({ id, code, name: code, isPartial: false, isDefault, calculationMethod: "PERCENTAGE_OF_GROSS", components: [comp("BASIC", 100)] });
const cr = (id: string, agreedRate: number, createdAt: string, over: Record<string, unknown> = {}) => ({ id, contractId: "k1", categoryId: "cat1", salaryStructureId: "sGuard", agreedRate, operativeSharePct: null, effectiveFrom: day("2026-06-01"), effectiveTo: null, createdAt: at(createdAt), ...over });
const pr = (id: string, monthlyGross: number, createdAt: string, over: Record<string, unknown> = {}) => ({ id, employeeId: "e1", monthlyGross, structureCode: null, effectiveFrom: day("2026-06-01"), effectiveTo: null, createdAt: at(createdAt), ...over });

function book(rates: unknown[], payRates: unknown[] = []) {
  const tables: Record<string, unknown[]> = {
    contractRate: rates,
    contract: [{ id: "k1", operativeSharePct: 70, businessLine: "GUARDING" }],
    salaryStructure: [structure("sGuard", "GUARD"), structure("sDefault", "DEFAULT", true)],
    employeePayRate: payRates,
  };
  const tx = new Proxy({}, { get: (_t, name: string) => (name in tables ? { findMany: async () => tables[name] } : (() => { throw new Error(`The rate book must not read ${name}`); })()) });
  return loadRateBook(tx as unknown as Tx, "org", day("2026-11-01"), day("2026-11-30"), 70);
}
const onContract = { contractId: "k1", categoryId: "cat1", date: day("2026-11-10") };
const both = <T>(a: T, b: T) => [[a, b], [b, a]];

describe("two contract rates that start on the same day", () => {
  const early = cr("cr-b-early", 100000, "2026-06-01T09:00:00Z");
  const late = cr("cr-a-late", 110000, "2026-06-01T11:00:00Z");

  it.each(both(early, late))("the one entered last is used, whichever way round the database returns them (a worked figure: 77,000.00, not 70,000.00)", async (x, y) => {
    const r = (await book([x, y])).resolve("e1", onContract)!;
    expect(r.source).toBe("CONTRACT_RATE");
    expect(r.key).toBe("CR:cr-a-late");
    expect(r.agreedRate).toBe(110000);
    expect(r.monthlyGross).toBe(77000);
  });

  it("the same answer from the rate lookup that other parts of payroll use", async () => {
    const b = await book([early, late]);
    expect(b.contractRate("k1", "cat1", day("2026-11-10"))!.id).toBe("cr-a-late");
    expect(b.structureFor("k1", "cat1", day("2026-11-10"))!.code).toBe("GUARD");
  });

  it.each(both(cr("a", 100000, "2026-06-01T09:00:00Z"), cr("b", 110000, "2026-06-01T09:00:00Z")))("with the same entry time too, the higher id is used, whichever way round they arrive", async (x, y) => {
    expect((await book([x, y])).resolve("e1", onContract)!.key).toBe("CR:b");
  });

  it("a later start still beats an earlier start that was entered later", async () => {
    const entered_late_but_starts_early = cr("old-start", 100000, "2026-12-01T09:00:00Z", { effectiveFrom: day("2026-01-01") });
    const entered_early_but_starts_late = cr("new-start", 110000, "2026-02-01T09:00:00Z");
    for (const rows of both(entered_late_but_starts_early, entered_early_but_starts_late)) expect((await book(rows)).resolve("e1", onContract)!.key).toBe("CR:new-start");
  });
});

describe("two personal pay rates that start on the same day", () => {
  const early = pr("pr-b-early", 250000, "2026-06-01T09:00:00Z");
  const late = pr("pr-a-late", 260000, "2026-06-01T11:00:00Z");

  it.each(both(early, late))("the one entered last is used, whichever way round the database returns them", async (x, y) => {
    const b = await book([cr("c1", 100000, "2026-01-01T00:00:00Z", { effectiveFrom: day("2026-01-01") })], [x, y]);
    const r = b.resolve("e1", onContract)!;
    expect(r.source).toBe("EMPLOYEE_PAY_RATE");
    expect(r.key.startsWith("PR:pr-a-late:")).toBe(true);
    expect(r.monthlyGross).toBe(260000);
    expect(b.employeePayRate("e1", day("2026-11-10"))!.id).toBe("pr-a-late");
  });

  it.each(both(pr("a", 250000, "2026-06-01T09:00:00Z"), pr("b", 260000, "2026-06-01T09:00:00Z")))("with the same entry time too, the higher id is used", async (x, y) => {
    expect((await book([], [x, y])).employeePayRate("e1", day("2026-11-10"))!.id).toBe("b");
  });
});
