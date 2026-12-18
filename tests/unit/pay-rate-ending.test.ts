import { describe, expect, it } from "vitest";
import { lookaheadEnd, payRatesEnding } from "@/lib/payroll/pay-rate-ending";
import { payRateEndingIssue } from "@/lib/payroll/people-check";

/**
 * docs/plans/csv-import-pay-rate-expiry.md, section 4.4: the safety net for a pay rate that has an end date. A person is flagged when a rate of theirs ends in the period being checked or in
 * the period after it AND nothing covers the day after it ends. Invented people only.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const rate = (employeeId: string, from: string, to: string | null) => ({ employeeId, effectiveFrom: d(from), effectiveTo: to ? d(to) : null });
// the period being checked is April 2100, so the look-ahead runs to the end of May 2100
const START = d("2100-04-01");
const LOOK = d("2100-05-31");
const ending = (rows: ReturnType<typeof rate>[]) => payRatesEnding(rows, START, LOOK);
const iso = (x: Date | undefined) => (x ? x.toISOString().slice(0, 10) : undefined);

describe("the end of the look-ahead window: the last day of the month after the period", () => {
  it("is the end of next month, including a year end and a leap year", () => {
    expect(iso(lookaheadEnd(2100, 4))).toBe("2100-05-31");
    expect(iso(lookaheadEnd(2026, 12))).toBe("2027-01-31");
    expect(iso(lookaheadEnd(2027, 1))).toBe("2027-02-28");
    expect(iso(lookaheadEnd(2028, 1))).toBe("2028-02-29");
    expect(iso(lookaheadEnd(2026, 11))).toBe("2026-12-31");
  });
});

describe("which pay rates are about to end", () => {
  it("flags a rate that ends inside the period, and one that ends inside the next period, with the day it ends", () => {
    const hits = ending([rate("a", "2099-01-01", "2100-04-20"), rate("b", "2099-01-01", "2100-05-31")]);
    expect(iso(hits.get("a"))).toBe("2100-04-20");
    expect(iso(hits.get("b"))).toBe("2100-05-31");
  });

  it("does not flag a rate that ends after the next period, one with no end date, or one that ended before the period began", () => {
    const hits = ending([rate("late", "2099-01-01", "2100-06-01"), rate("open", "2099-01-01", null), rate("old", "2099-01-01", "2100-03-31")]);
    expect(hits.size).toBe(0);
  });

  it("the last day of the period before it begins is 'long ago'; the first day of the period is not", () => {
    expect(ending([rate("x", "2099-01-01", "2100-04-01")]).has("x")).toBe(true);
    expect(ending([rate("x", "2099-01-01", "2100-03-31")]).has("x")).toBe(false);
  });

  it("does not flag a rate when another rate takes over the very next day, or one that is already in force and open-ended", () => {
    expect(ending([rate("a", "2099-01-01", "2100-04-30"), rate("a", "2100-05-01", null)]).size).toBe(0);
    expect(ending([rate("a", "2099-01-01", "2100-04-30"), rate("a", "2100-05-01", "2100-12-31")]).size).toBe(0);
    expect(ending([rate("a", "2099-01-01", "2100-04-30"), rate("a", "2100-01-01", null)]).size).toBe(0); // a later-starting open rate already covers the day after
  });

  it("flags a rate whose replacement starts later, leaving a gap, and says the day the first rate ends", () => {
    const hits = ending([rate("a", "2099-01-01", "2100-04-30"), rate("a", "2100-05-10", null)]);
    expect(iso(hits.get("a"))).toBe("2100-04-30");
  });

  it("takes the earliest uncovered end when a person has more than one, and treats each person on their own", () => {
    const hits = ending([rate("a", "2100-04-20", "2100-05-15"), rate("a", "2099-01-01", "2100-04-10"), rate("b", "2099-01-01", null), rate("c", "2099-01-01", "2100-05-01")]);
    expect(iso(hits.get("a"))).toBe("2100-04-10");
    expect(hits.has("b")).toBe(false);
    expect(iso(hits.get("c"))).toBe("2100-05-01");
    // another person's open rate never covers a
    expect(ending([rate("a", "2099-01-01", "2100-04-30"), rate("z", "2100-01-01", null)]).has("a")).toBe(true);
  });
});

describe("the finding", () => {
  it("is a warning in the salary group with a fixed code, names the person and the day, and says what happens after", () => {
    const i = payRateEndingIssue({ tag: "EMP-00007 Ada Obi" }, "2100-04-20");
    expect(i).toMatchObject({ category: "SALARY", severity: "WARNING", code: "PAY_RATE_ENDING" });
    expect(i.message).toContain("EMP-00007 Ada Obi");
    expect(i.message).toContain("2100-04-20");
    expect(i.message).toMatch(/new one/i);
  });
});
