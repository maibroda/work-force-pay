import { describe, expect, it } from "vitest";
import { loadRateBook } from "@/server/services/rates";
import type { Tx } from "@/server/services/_base";

/**
 * docs/plans/unordered-reads-fixes.md (answer 1): two contract rates for one contract and grade, or two personal pay rates for one person, that start on the SAME day: the one entered last
 * applies, whichever order the database returns the rows in. The rows are handed to the rate book in both orders. A stand-in database is used, as in rates-pay-rate-precedence.test.ts.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const comp = (code: string, pct: number) => ({ code, name: code, calcType: "PERCENTAGE", percentage: pct, fixedAmount: null, formula: null, taxable: true, pensionable: true, employerCost: false, active: true, sortOrder: 1 });
const structure = (id: string, code: string, isDefault = false) => ({ id, code, name: code, isPartial: false, isDefault, calculationMethod: "PERCENTAGE_OF_GROSS", components: [comp("BASIC", 100)] });

function book(over: { payRates?: unknown[]; rates?: unknown[] }) {
  const tables: Record<string, unknown[]> = {
    contractRate: over.rates ?? [],
    contract: [{ id: "k1", operativeSharePct: 70, businessLine: "GUARDING" }],
    salaryStructure: [structure("sGuard", "GUARD"), structure("sDefault", "DEFAULT", true)],
    employeePayRate: over.payRates ?? [],
  };
  const tx = new Proxy({}, { get: (_t, name: string) => (name in tables ? { findMany: async () => tables[name] } : (() => { throw new Error(`The rate book must not read ${name}`); })()) });
  return loadRateBook(tx as unknown as Tx, "org", day("2027-03-01"), day("2027-03-31"), 70);
}
const cr = (id: string, agreedRate: number, entered: string, over: Record<string, unknown> = {}) => ({ id, contractId: "k1", categoryId: "cat1", salaryStructureId: "sGuard", agreedRate, operativeSharePct: null, effectiveFrom: day("2027-03-01"), effectiveTo: null, createdAt: new Date(entered), ...over });
const pr = (id: string, monthlyGross: number, entered: string) => ({ id, employeeId: "e1", monthlyGross, structureCode: null, effectiveFrom: day("2027-03-01"), effectiveTo: null, createdAt: new Date(entered) });
const onContract = { contractId: "k1", categoryId: "cat1", date: day("2027-03-10") };

describe("two rates that start on the same day", () => {
  const first = cr("r1", 120000, "2027-02-20T08:00:00Z");
  const correction = cr("r2", 125000, "2027-02-25T08:00:00Z");

  it("contract rate: the one entered last applies in either order (125,000 x 70% = 87,500, not 84,000)", async () => {
    for (const rows of [[first, correction], [correction, first]]) {
      const r = (await book({ rates: rows })).resolve("e9", onContract)!;
      expect(r.source).toBe("CONTRACT_RATE");
      expect(r.agreedRate).toBe(125000);
      expect(r.monthlyGross).toBe(87500);
    }
  });

  it("personal pay rate: the one entered last applies in either order", async () => {
    const a = pr("p1", 250000, "2027-02-20T08:00:00Z");
    const b = pr("p2", 260000, "2027-02-25T08:00:00Z");
    for (const rows of [[a, b], [b, a]]) {
      const r = (await book({ rates: [first], payRates: rows })).resolve("e1", onContract)!;
      expect(r.source).toBe("EMPLOYEE_PAY_RATE");
      expect(r.monthlyGross).toBe(260000);
    }
  });

  it("a later START still beats an earlier one, whatever was entered when (the rule only breaks ties)", async () => {
    const earlierEnteredLater = cr("r3", 90000, "2027-02-28T08:00:00Z", { effectiveFrom: day("2027-02-01"), effectiveTo: null });
    const r = (await book({ rates: [earlierEnteredLater, correction] })).resolve("e9", onContract)!;
    expect(r.agreedRate).toBe(125000);
  });
});
