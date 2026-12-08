import { describe, expect, it } from "vitest";
import { POLICY_DEFINITIONS } from "@/lib/policy-register";
import { paidSickDates } from "@/lib/payroll/sick-pay";
import { DEFAULT_SICK_DAYS_PER_YEAR, sickBalance } from "@/lib/sick-leave";

/**
 * The founder's instruction of 2026-12-08: paid sick leave is 12 working days a year, paid for as long as the days do not go beyond 12 in the leave year.
 * 12 is the default for NEW leave policies; a policy a company has already saved keeps the figure it has. Days beyond the figure are not refused (sickness is not optional), they are not paid.
 * Dates are invented: 2043-06-01 is a Monday.
 */
const days = (from: number, count: number) => Array.from({ length: count }, (_, i) => new Date(Date.UTC(2043, 5, from + i)).toISOString().slice(0, 10));
const everyDay = new Set([0, 1, 2, 3, 4, 5, 6]);

describe("the default number of paid sick days a year", () => {
  it("is 12", () => {
    expect(DEFAULT_SICK_DAYS_PER_YEAR).toBe(12);
  });

  it("is what the policy register tells people: twelve, not five", () => {
    const p1 = POLICY_DEFINITIONS.find((p) => p.ref === "P1")!;
    expect(p1.summary).toMatch(/twelve paid sick days a year/i);
    expect(p1.summary).toMatch(/first twelve working days/i);
    expect(p1.summary).not.toMatch(/\bfive\b/i);
  });
});

describe("paid for as long as it does not go beyond 12 days in the leave year", () => {
  it("pays every day of a spell of 12 working days, and nothing is beyond the figure", () => {
    const spell = days(1, 12);
    const r = paidSickDates({ yearDates: spell, entitled: DEFAULT_SICK_DAYS_PER_YEAR, dates: spell, weekdays: everyDay });
    expect(r.paid).toEqual(spell);
    expect(r.beyondEntitlement).toEqual([]);
  });

  it("pays the first 12 days of a longer spell, in date order, and not the 13th to the 15th", () => {
    const spell = days(1, 15);
    const r = paidSickDates({ yearDates: spell, entitled: DEFAULT_SICK_DAYS_PER_YEAR, dates: spell, weekdays: everyDay });
    expect(r.paid).toEqual(spell.slice(0, 12));
    expect(r.beyondEntitlement).toEqual(spell.slice(12));
  });

  it("counts the days of all the spells of the leave year together: 8 days, then 6 more, pays 4 of the 6", () => {
    const first = days(1, 8);
    const second = days(20, 6);
    const r = paidSickDates({ yearDates: [...first, ...second], entitled: DEFAULT_SICK_DAYS_PER_YEAR, dates: second, weekdays: everyDay });
    expect(r.paid).toEqual(second.slice(0, 4));
    expect(r.beyondEntitlement).toEqual(second.slice(4));
  });

  it("shows the balance against 12: days used and waiting come off, and it never goes below nothing", () => {
    const cycleStart = new Date(Date.UTC(2043, 0, 1));
    const spells = [
      { cycleStart, status: "APPROVED", workingDays: 7 },
      { cycleStart, status: "PENDING", workingDays: 3 },
      { cycleStart, status: "REJECTED", workingDays: 9 }, // does not count
    ];
    expect(sickBalance(DEFAULT_SICK_DAYS_PER_YEAR, spells, cycleStart)).toEqual({ entitled: 12, approved: 7, pending: 3, remaining: 2 });
    expect(sickBalance(DEFAULT_SICK_DAYS_PER_YEAR, [{ cycleStart, status: "APPROVED", workingDays: 14 }], cycleStart).remaining).toBe(0);
  });
});
