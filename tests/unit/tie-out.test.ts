import { describe, expect, it } from "vitest";
import { toKobo } from "@/lib/money-exact";
import { compareTieOut } from "@/lib/payroll/tie-out";

/**
 * Payroll governance step 2: the three-way tie-out. The payslips' net pay, the net salaries payable in the ledger and the bank payments must be equal to the kobo.
 * Not "close", not "within a naira": equal. All amounts are whole kobo; nothing here is a floating-point number.
 */
const k = (naira: string) => toKobo(naira);

describe("comparing payslips, ledger and bank", () => {
  it("agrees when all three are the same to the kobo", () => {
    const r = compareTieOut({ payslips: k("1250000.50"), ledger: k("1250000.50"), bank: k("1250000.50") });
    expect(r.agrees).toBe(true);
    expect(r.differences).toEqual([]);
    expect(r.missing).toEqual([]);
  });

  it("does not agree when one side is a single kobo out, and says which pairs differ and by how much", () => {
    const r = compareTieOut({ payslips: k("1250000.50"), ledger: k("1250000.51"), bank: k("1250000.50") });
    expect(r.agrees).toBe(false);
    // the ledger is one kobo more than both the payslips and the bank, so both pairs are named
    expect(r.differences).toEqual([
      { between: "payslips and ledger", amount: -1 },
      { between: "ledger and bank", amount: 1 },
    ]);
  });

  it("names every pair that differs", () => {
    const r = compareTieOut({ payslips: k("100.00"), ledger: k("100.00"), bank: k("90.00") });
    expect(r.agrees).toBe(false);
    expect(r.differences).toEqual([
      { between: "payslips and bank", amount: 1000 },
      { between: "ledger and bank", amount: 1000 },
    ]);
  });

  it("cannot agree while a figure is missing (no journal posted, or no payments made yet)", () => {
    const noLedger = compareTieOut({ payslips: k("100.00"), ledger: null, bank: k("100.00") });
    expect(noLedger.agrees).toBe(false);
    expect(noLedger.missing).toEqual(["ledger"]);
    const none = compareTieOut({ payslips: k("100.00"), ledger: null, bank: null });
    expect(none.missing).toEqual(["ledger", "bank"]);
    expect(none.differences).toEqual([]); // a missing figure is not reported as a difference of the whole amount
  });

  it("treats three zero totals as agreeing (a payroll with nothing to pay)", () => {
    expect(compareTieOut({ payslips: k("0"), ledger: k("0"), bank: k("0") }).agrees).toBe(true);
  });

  it("is exact where floating-point arithmetic is not: the same total reached by different routes", () => {
    // 0.10 + 0.20 is 0.30000000000000004 in floating point; in kobo it is exactly 30.
    const viaParts = toKobo("0.10") + toKobo("0.20");
    expect(compareTieOut({ payslips: viaParts as never, ledger: k("0.30"), bank: k("0.30") }).agrees).toBe(true);
  });
});
