import { describe, expect, it } from "vitest";
import {
  PRODUCTIVITY_METRIC_IDS,
  PRODUCTIVITY_REGISTRY,
  absenteeismRate,
  absentDaysInSpells,
  attendanceRate,
  overtimeSummary,
  pct1,
  postCoverage,
  registerTotals,
  revenuePerHead,
} from "@/lib/productivity-metrics";
import { METRIC_IDS, issuedRevenue } from "@/lib/hr-metrics";
import { asKobo, koboToNumber } from "@/lib/money-exact";

/**
 * HR analytics, PIECE A5 (the founder's choices of 2026-12-03): the pure rules of the productivity page. Absenteeism is ABSENT days over scheduled days (PRESENT, LATE, ABSENT, LEAVE; OFF and SUSPENDED are not
 * scheduled); post coverage counts, per site and day, the operatives present up to the approved strength, over the approved strength; revenue is divided by an average of the opening and closing headcount.
 */
describe("the productivity registry", () => {
  it("is a separate registry from the executive dashboard's four metrics", () => {
    for (const id of PRODUCTIVITY_METRIC_IDS) expect((METRIC_IDS as readonly string[]).includes(id)).toBe(false);
  });

  it("gives every metric a written formula, a source, a denominator and the rules that make it unreliable", () => {
    for (const id of PRODUCTIVITY_METRIC_IDS) {
      const m = PRODUCTIVITY_REGISTRY[id];
      expect(m.id).toBe(id);
      expect(m.formula.length).toBeGreaterThan(40);
      expect(m.source.length).toBeGreaterThan(10);
      expect(m.denominator.length).toBeGreaterThan(5);
      expect(m.qualityRules.length).toBeGreaterThan(0);
    }
  });

  it("says which direction is better, and leaves overtime neutral so it never gets a target", () => {
    expect(PRODUCTIVITY_REGISTRY["absenteeism-rate"].betterWhen).toBe("lower");
    expect(PRODUCTIVITY_REGISTRY["post-coverage"].betterWhen).toBe("higher");
    expect(PRODUCTIVITY_REGISTRY["revenue-per-employee"].betterWhen).toBe("higher");
    expect(PRODUCTIVITY_REGISTRY["overtime-hours"].betterWhen).toBe("neutral");
  });
});

describe("a percentage to one decimal, rounded half up", () => {
  it("rounds half up with whole-number arithmetic", () => {
    expect(pct1(1, 3)).toBe(33.3);
    expect(pct1(2, 3)).toBe(66.7);
    expect(pct1(1, 8)).toBe(12.5);
    expect(pct1(1, 16)).toBe(6.3); // 6.25 -> half up
    expect(pct1(0, 5)).toBe(0);
  });
  it("gives no figure when there is nothing to divide by", () => {
    expect(pct1(0, 0)).toBeNull();
    expect(pct1(3, 0)).toBeNull();
  });
});

describe("the register totals and absenteeism", () => {
  const totals = registerTotals([
    { status: "PRESENT", count: 80 },
    { status: "LATE", count: 10 },
    { status: "ABSENT", count: 6 },
    { status: "LEAVE", count: 4 },
    { status: "OFF", count: 50 },
    { status: "SUSPENDED", count: 3 },
  ]);

  it("schedules a day when it is PRESENT, LATE, ABSENT or LEAVE, and not when it is OFF or SUSPENDED", () => {
    expect(totals).toEqual({ present: 80, late: 10, absent: 6, leave: 4, scheduled: 100 });
  });

  it("absenteeism is absent days over scheduled days", () => {
    expect(absenteeismRate(totals)).toBe(6);
  });

  it("attendance is present plus late over scheduled days", () => {
    expect(attendanceRate(totals)).toBe(90);
  });

  it("adds rows of the same status together", () => {
    const t = registerTotals([
      { status: "ABSENT", count: 1 },
      { status: "ABSENT", count: 2 },
      { status: "PRESENT", count: 7 },
    ]);
    expect(t.absent).toBe(3);
    expect(t.scheduled).toBe(10);
  });

  it("gives no figure when no day was scheduled, never a zero", () => {
    const none = registerTotals([{ status: "OFF", count: 9 }]);
    expect(none.scheduled).toBe(0);
    expect(absenteeismRate(none)).toBeNull();
    expect(attendanceRate(none)).toBeNull();
  });

  it("ignores a status it does not know rather than counting it as scheduled", () => {
    expect(registerTotals([{ status: "SOMETHING_NEW", count: 5 }, { status: "PRESENT", count: 1 }]).scheduled).toBe(1);
  });
});

describe("post coverage", () => {
  it("counts the operatives present up to the approved strength, over the approved strength", () => {
    const r = postCoverage([
      { beatId: "A", date: "2026-10-01", present: 4, strength: 5 },
      { beatId: "A", date: "2026-10-02", present: 5, strength: 5 },
    ]);
    expect(r).toMatchObject({ covered: 9, required: 10, rate: 90, sitesUsed: 1, sitesLeftOut: 0, siteDays: 2 });
  });

  it("never lets extra people on a day make up for a short day: a surplus is capped at the strength", () => {
    const r = postCoverage([
      { beatId: "A", date: "2026-10-01", present: 8, strength: 5 }, // 3 over
      { beatId: "A", date: "2026-10-02", present: 2, strength: 5 }, // 3 short
    ]);
    expect(r.covered).toBe(7);
    expect(r.required).toBe(10);
    expect(r.rate).toBe(70);
  });

  it("adds across sites and days", () => {
    const r = postCoverage([
      { beatId: "A", date: "2026-10-01", present: 3, strength: 3 },
      { beatId: "B", date: "2026-10-01", present: 1, strength: 2 },
      { beatId: "B", date: "2026-10-02", present: 0, strength: 2 },
    ]);
    expect(r).toMatchObject({ covered: 4, required: 7, rate: 57.1, sitesUsed: 2, siteDays: 3 });
  });

  it("leaves out a site with no approved strength and counts it", () => {
    const r = postCoverage([
      { beatId: "A", date: "2026-10-01", present: 3, strength: 3 },
      { beatId: "NOSTRENGTH", date: "2026-10-01", present: 5, strength: null },
      { beatId: "ZERO", date: "2026-10-01", present: 5, strength: 0 },
      { beatId: "ZERO", date: "2026-10-02", present: 5, strength: 0 },
    ]);
    expect(r).toMatchObject({ covered: 3, required: 3, rate: 100, sitesUsed: 1, sitesLeftOut: 2 });
  });

  it("gives no figure when no site has an approved strength", () => {
    const r = postCoverage([{ beatId: "A", date: "2026-10-01", present: 3, strength: null }]);
    expect(r.rate).toBeNull();
    expect(r.sitesLeftOut).toBe(1);
    expect(postCoverage([]).rate).toBeNull();
  });
});

describe("overtime", () => {
  it("adds hours exactly in hundredths, with no floating point drift", () => {
    const o = overtimeSummary(["0.10", "0.20", "1.15", "2.5"], 3, 5);
    expect(o.totalHours).toBe(3.95);
    expect(o.records).toBe(4);
  });

  it("gives hours per deployed operative over the average of the opening and closing number deployed", () => {
    // 3.95 hours over an average of (3 + 5) / 2 = 4 operatives = 0.9875, to two decimals half up = 0.99
    expect(overtimeSummary(["0.10", "0.20", "1.15", "2.5"], 3, 5).perOperative).toBe(0.99);
    // 10 hours over an average of 4 = 2.5
    expect(overtimeSummary(["10"], 4, 4).perOperative).toBe(2.5);
  });

  it("rounds half up", () => {
    // 0.01 hour over an average of 2 = 0.005 -> 0.01
    expect(overtimeSummary(["0.01"], 2, 2).perOperative).toBe(0.01);
  });

  it("has a total but no per-operative figure when nobody was deployed", () => {
    const o = overtimeSummary(["4"], 0, 0);
    expect(o.totalHours).toBe(4);
    expect(o.perOperative).toBeNull();
  });

  it("no overtime recorded is a total of zero records, shown as none, not as an invented zero per person", () => {
    const o = overtimeSummary([], 3, 3);
    expect(o.records).toBe(0);
    expect(o.totalHours).toBe(0);
  });
});

describe("revenue per head", () => {
  it("divides the revenue by the average of the opening and closing headcount, in kobo, rounded half up once", () => {
    // 1,000,000.00 over (10 + 12) / 2 = 11 -> 90,909.0909... -> 90,909.09
    const r = revenuePerHead(asKobo(100_000_000), 10, 12);
    expect(koboToNumber(r!)).toBe(90909.09);
  });

  it("rounds half up to the kobo", () => {
    // 0.01 over an average of 2 = 0.005 -> half a kobo -> up to 0.01? 1 kobo / 2 = 0.5 kobo -> 1 kobo
    expect(revenuePerHead(asKobo(1), 2, 2)).toBe(1);
    // 3 kobo over an average of 2 = 1.5 -> 2
    expect(revenuePerHead(asKobo(3), 2, 2)).toBe(2);
  });

  it("handles an odd total of opening and closing heads (a half head on average)", () => {
    // 100.00 over (1 + 2) / 2 = 1.5 -> 66.666 -> 66.67
    expect(koboToNumber(revenuePerHead(asKobo(10_000), 1, 2)!)).toBe(66.67);
  });

  it("gives no figure when there were no people at either end of the month", () => {
    expect(revenuePerHead(asKobo(10_000), 0, 0)).toBeNull();
  });

  it("uses one head at one end only", () => {
    // average of (0 + 4) / 2 = 2
    expect(koboToNumber(revenuePerHead(asKobo(10_000), 0, 4)!)).toBe(50);
  });
});

describe("the invoiced revenue the dashboard and this page share", () => {
  const inv = (status: string, subtotal: string) => ({ status, subtotal });
  it("counts issued, partly paid and paid invoices by their subtotal, in kobo", () => {
    const r = issuedRevenue([inv("ISSUED", "1000.10"), inv("PAID", "2000.20"), inv("PARTIALLY_PAID", "0.05"), inv("DRAFT", "999999"), inv("SUBMITTED", "999999"), inv("VOID", "999999")]);
    expect(koboToNumber(r!)).toBe(3000.35);
  });
  it("gives no figure when no invoice counts, never a zero", () => {
    expect(issuedRevenue([inv("DRAFT", "5")])).toBeNull();
    expect(issuedRevenue([])).toBeNull();
  });
});

describe("absent days inside an approved sick spell", () => {
  const spells = [
    { employeeId: "e1", startDate: "2026-10-05", endDate: "2026-10-09" },
    { employeeId: "e2", startDate: "2026-10-20", endDate: "2026-10-20" },
  ];
  it("counts an absent day that falls inside the same person's spell, ends included", () => {
    const absent = [
      { employeeId: "e1", date: "2026-10-05" },
      { employeeId: "e1", date: "2026-10-09" },
      { employeeId: "e1", date: "2026-10-10" }, // after the spell
      { employeeId: "e2", date: "2026-10-20" },
      { employeeId: "e2", date: "2026-10-06" }, // someone else's spell does not cover it
      { employeeId: "e3", date: "2026-10-06" }, // no spell
    ];
    expect(absentDaysInSpells(absent, spells)).toBe(3);
  });
  it("counts a day once even when spells overlap", () => {
    const twice = [...spells, { employeeId: "e1", startDate: "2026-10-07", endDate: "2026-10-08" }];
    expect(absentDaysInSpells([{ employeeId: "e1", date: "2026-10-07" }], twice)).toBe(1);
  });
  it("is zero with no spells", () => {
    expect(absentDaysInSpells([{ employeeId: "e1", date: "2026-10-07" }], [])).toBe(0);
  });
});
