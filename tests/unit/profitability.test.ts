import { describe, expect, it } from "vitest";
import { pctToRate, toKobo } from "@/lib/money-exact";
import { addMonths, addProfitLines, isUnprofitable, monthRange, profitLine } from "@/lib/profitability";

/**
 * The profitability arithmetic (G6 of the core workflow audit). Everything is in whole kobo through lib/money-exact.ts; a margin is held in hundredths of a percent so
 * that nothing is ever a floating-point money figure. All figures here are invented.
 */
const k = (naira: string) => toKobo(naira);
const rate = (pct: string) => pctToRate(pct);

describe("profitLine: one contract in one payroll", () => {
  it("gross = revenue - cost - other costs; back office = the % of revenue; net = gross - back office; margins in hundredths of a percent", () => {
    const l = profitLine({ revenue: k("1000000.00"), cost: k("700000.00"), otherCosts: k("120000.50") }, rate("15"));
    expect(l.grossContribution).toBe(k("179999.50"));
    expect(l.backOfficeCharges).toBe(k("150000.00"));
    expect(l.netContribution).toBe(k("29999.50"));
    expect(l.grossMarginHundredths).toBe(1800); // 17,999,950 / 100,000,000 = 17.9999.. % -> 18.00 %
    expect(l.netMarginHundredths).toBe(300); // 2,999,950 / 100,000,000 = 3.00 %
  });

  it("rounds the back office charge half up to the kobo, once (15% of 100.03 is 15.0045, so 15.00; 15% of 100.10 is 15.015, so 15.02)", () => {
    expect(profitLine({ revenue: k("100.03"), cost: k("0"), otherCosts: k("0") }, rate("15")).backOfficeCharges).toBe(k("15.00"));
    expect(profitLine({ revenue: k("100.10"), cost: k("0"), otherCosts: k("0") }, rate("15")).backOfficeCharges).toBe(k("15.02"));
  });

  it("a loss is negative, and its margin is negative", () => {
    const l = profitLine({ revenue: k("500000.00"), cost: k("480000.00"), otherCosts: k("60000.00") }, rate("10"));
    expect(l.grossContribution).toBe(k("-40000.00"));
    expect(l.netContribution).toBe(k("-90000.00"));
    expect(l.netMarginHundredths).toBe(-1800);
  });

  it("has no margin (null, not zero and not a division error) when there is no revenue", () => {
    const l = profitLine({ revenue: k("0"), cost: k("1000.00"), otherCosts: k("0") }, rate("15"));
    expect(l.grossMarginHundredths).toBeNull();
    expect(l.netMarginHundredths).toBeNull();
    expect(l.netContribution).toBe(k("-1000.00"));
  });
});

describe("addProfitLines: several payrolls or contracts added together", () => {
  it("adds the parts and the back office charges exactly, then works the contributions and margins from the sums (not an average of margins)", () => {
    const a = profitLine({ revenue: k("100.10"), cost: k("50.00"), otherCosts: k("10.00") }, rate("15")); // back office 15.02
    const b = profitLine({ revenue: k("100.10"), cost: k("60.00"), otherCosts: k("0") }, rate("15")); // back office 15.02
    const sum = addProfitLines([a, b]);
    expect(sum.revenue).toBe(k("200.20"));
    expect(sum.cost).toBe(k("110.00"));
    expect(sum.otherCosts).toBe(k("10.00"));
    expect(sum.backOfficeCharges).toBe(k("30.04")); // the sum of the two rounded charges, not 15% of 200.20 (30.03)
    expect(sum.grossContribution).toBe(k("80.20"));
    expect(sum.netContribution).toBe(k("50.16"));
  });

  it("is the empty line for no lines", () => {
    const sum = addProfitLines([]);
    expect([sum.revenue, sum.cost, sum.netContribution]).toEqual([0, 0, 0]);
    expect(sum.netMarginHundredths).toBeNull();
  });
});

describe("isUnprofitable: net margin below the threshold the viewer typed", () => {
  const line = (revenue: string, cost: string) => profitLine({ revenue: k(revenue), cost: k(cost), otherCosts: k("0") }, rate("0"));

  it("at a threshold of 0 flags only a loss; a break-even contract is not flagged", () => {
    expect(isUnprofitable(line("1000.00", "1000.01"), rate("0"))).toBe(true);
    expect(isUnprofitable(line("1000.00", "1000.00"), rate("0"))).toBe(false);
    expect(isUnprofitable(line("1000.00", "900.00"), rate("0"))).toBe(false);
  });

  it("flags a margin below a higher threshold, and not one exactly at it (compared exactly, with no rounding)", () => {
    expect(isUnprofitable(line("1000.00", "900.00"), rate("10"))).toBe(false); // exactly 10%
    expect(isUnprofitable(line("1000.00", "900.01"), rate("10"))).toBe(true); // 9.999%
    expect(isUnprofitable(line("3.00", "2.00"), rate("33.3333"))).toBe(false); // 33.3333...% is not below 33.3333%
    expect(isUnprofitable(line("3.00", "2.01"), rate("33.3333"))).toBe(true);
  });

  it("no revenue: flagged if there is any cost, not flagged if there is nothing at all", () => {
    expect(isUnprofitable(line("0", "10.00"), rate("0"))).toBe(true);
    expect(isUnprofitable(line("0", "0"), rate("0"))).toBe(false);
  });
});

describe("monthRange: the months from one month to another", () => {
  it("lists them inclusive, across a year end", () => {
    expect(monthRange("2027-11", "2028-02")).toEqual(["2027-11", "2027-12", "2028-01", "2028-02"]);
    expect(monthRange("2027-05", "2027-05")).toEqual(["2027-05"]);
  });

  it("refuses a bad format, a reversed range, an impossible month and more than 24 months", () => {
    expect(() => monthRange("2027-5", "2027-06")).toThrow(/month/i);
    expect(() => monthRange("2027-13", "2027-14")).toThrow(/month/i);
    expect(() => monthRange("2027-06", "2027-05")).toThrow(/before/i);
    expect(() => monthRange("2025-01", "2027-02")).toThrow(/24/);
    expect(monthRange("2025-01", "2026-12")).toHaveLength(24);
  });
});

describe("addMonths: a month some months earlier or later", () => {
  it("moves across year ends in both directions", () => {
    expect(addMonths("2027-03", -5)).toBe("2026-10");
    expect(addMonths("2027-12", 1)).toBe("2028-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2027-06", 0)).toBe("2027-06");
  });
  it("refuses a bad month", () => {
    expect(() => addMonths("2027-6", 1)).toThrow(/month/i);
  });
});
