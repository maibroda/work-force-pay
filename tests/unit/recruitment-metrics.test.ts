import { describe, expect, it } from "vitest";
import { asKobo, koboToNumber } from "@/lib/money-exact";
import {
  AGE_BANDS,
  COST_CATEGORIES,
  COST_CATEGORY_LABELS,
  RECRUITMENT_METRIC_IDS,
  RECRUITMENT_REGISTRY,
  acceptanceRate,
  ageBand,
  costPerHire,
  currentTarget,
  daysBetween,
  funnelLevel,
  funnelStages,
  summariseDays,
  targetStatus,
} from "@/lib/recruitment-metrics";

/**
 * HR analytics, PIECE A4 (the founder's choices of 2026-12-03): recruitment. Time to fill (requisition approved to offer accepted), time to hire (candidate applied to offer accepted),
 * cost per hire (the month's recorded cash costs divided by the month's hires), the offer acceptance rate, the funnel, ageing and targets. Pure rules, no database, no clock. All figures invented.
 */
describe("the four recruitment metrics", () => {
  it("each has one written definition, a unit and which direction is better", () => {
    expect([...RECRUITMENT_METRIC_IDS]).toEqual(["time-to-fill", "time-to-hire", "cost-per-hire", "offer-acceptance-rate"]);
    const dir = Object.fromEntries(RECRUITMENT_METRIC_IDS.map((id) => [id, [RECRUITMENT_REGISTRY[id].unit, RECRUITMENT_REGISTRY[id].betterWhen]]));
    expect(dir).toEqual({
      "time-to-fill": ["days", "lower"],
      "time-to-hire": ["days", "lower"],
      "cost-per-hire": ["naira", "lower"],
      "offer-acceptance-rate": ["percent", "higher"],
    });
    for (const id of RECRUITMENT_METRIC_IDS) {
      const m = RECRUITMENT_REGISTRY[id];
      expect(m.name.length).toBeGreaterThan(3);
      expect(m.formula.length).toBeGreaterThan(40);
      expect(m.source.length).toBeGreaterThan(10);
      expect(m.denominator.length).toBeGreaterThan(3);
      expect(m.qualityRules.length).toBeGreaterThan(0);
    }
  });

  it("says in words what is measured to: time to fill and time to hire both end at the day the offer was accepted", () => {
    expect(RECRUITMENT_REGISTRY["time-to-fill"].formula).toMatch(/requisition.*approved/i);
    expect(RECRUITMENT_REGISTRY["time-to-fill"].formula).toMatch(/accepted/i);
    expect(RECRUITMENT_REGISTRY["time-to-hire"].formula).toMatch(/applied/i);
    expect(RECRUITMENT_REGISTRY["cost-per-hire"].formula).toMatch(/staff time|salar/i); // says what is NOT counted
  });
});

describe("days between two dates", () => {
  it("is the whole number of days from the first to the second", () => {
    expect(daysBetween("2026-10-01", "2026-10-31")).toBe(30);
    expect(daysBetween("2026-08-01", "2026-10-08")).toBe(68);
    expect(daysBetween("2026-10-08", "2026-10-08")).toBe(0);
    expect(daysBetween("2026-12-20", "2027-01-05")).toBe(16);
  });
});

describe("the average and the median of a set of durations", () => {
  it("gives the count, the average and the median to one decimal, rounded half up", () => {
    expect(summariseDays([10, 20, 30])).toEqual({ count: 3, ignored: 0, average: 20, median: 20 });
    expect(summariseDays([10, 15])).toMatchObject({ average: 12.5, median: 12.5 });
    expect(summariseDays([1, 1, 2])).toMatchObject({ average: 1.3, median: 1 }); // 1.333 -> 1.3
    expect(summariseDays([1, 2, 2])).toMatchObject({ average: 1.7, median: 2 }); // 1.667 -> 1.7
    expect(summariseDays([1, 2, 2, 2])).toMatchObject({ average: 1.8, median: 2 }); // 1.75 rounds half up to 1.8
    expect(summariseDays([5, 7, 100, 9]).median).toBe(8); // sorted 5, 7, 9, 100: middle two are 7 and 9
  });

  it("has no figure, never a zero, when there is nothing to measure", () => {
    expect(summariseDays([])).toEqual({ count: 0, ignored: 0, average: null, median: null });
  });

  it("leaves out a negative duration (a date that is out of order) and says how many", () => {
    expect(summariseDays([10, -3, 20])).toEqual({ count: 2, ignored: 1, average: 15, median: 15 });
    expect(summariseDays([-1])).toEqual({ count: 0, ignored: 1, average: null, median: null });
  });
});

describe("the offer acceptance rate", () => {
  it("is accepted over accepted plus declined, to one decimal, rounded half up", () => {
    expect(acceptanceRate(3, 1)).toBe(75);
    expect(acceptanceRate(2, 1)).toBe(66.7);
    expect(acceptanceRate(1, 0)).toBe(100);
    expect(acceptanceRate(0, 4)).toBe(0);
    expect(acceptanceRate(1, 7)).toBe(12.5);
    expect(acceptanceRate(1, 15)).toBe(6.3); // 6.25 rounds half up
  });

  it("has no figure when nobody has answered an offer", () => {
    expect(acceptanceRate(0, 0)).toBeNull();
  });
});

describe("cost per hire", () => {
  it("is the recorded cost divided by the hires, in whole kobo, rounded half up once", () => {
    expect(koboToNumber(costPerHire(asKobo(1_000_000), 3)!)).toBe(3333.33); // 10,000.00 / 3
    expect(koboToNumber(costPerHire(asKobo(100_001), 2)!)).toBe(500.01); // 1,000.01 / 2 = 500.005, a half kobo, rounds up to 500.01
  });

  it("rounds a half kobo up", () => {
    // 17,900,075 kobo / 2 = 8,950,037.5 kobo: rounds up to 8,950,038 kobo
    expect(costPerHire(asKobo(17_900_075), 2)).toBe(8_950_038);
    expect(costPerHire(asKobo(100_001), 2)).toBe(50_001); // 50,000.5 -> 50,001 kobo
  });

  it("has no figure with no hires, never a division by zero", () => {
    expect(costPerHire(asKobo(500_000), 0)).toBeNull();
  });
});

describe("a target and whether a figure meets it", () => {
  it("meets a lower-is-better target at or under it, and misses it above", () => {
    expect(targetStatus(44, 45, "lower")).toBe("MEETS");
    expect(targetStatus(45, 45, "lower")).toBe("MEETS");
    expect(targetStatus(45.1, 45, "lower")).toBe("MISSES");
  });

  it("meets a higher-is-better target at or over it, and misses it below", () => {
    expect(targetStatus(80, 75, "higher")).toBe("MEETS");
    expect(targetStatus(75, 75, "higher")).toBe("MEETS");
    expect(targetStatus(66.7, 75, "higher")).toBe("MISSES");
  });

  it("says no target when none is set, and unknown when there is no figure, never a guess", () => {
    expect(targetStatus(50, null, "lower")).toBe("NO_TARGET");
    expect(targetStatus(null, 45, "lower")).toBe("UNKNOWN");
    expect(targetStatus(null, null, "lower")).toBe("NO_TARGET");
  });

  it("uses the target in force on the day: the latest one that has started, none before the first", () => {
    const history = [
      { effectiveFrom: "2026-01-01", value: 45 },
      { effectiveFrom: "2026-11-01", value: 60 },
      { effectiveFrom: "2026-06-01", value: 50 },
    ];
    expect(currentTarget(history, "2025-12-31")).toBeNull();
    expect(currentTarget(history, "2026-01-01")).toBe(45);
    expect(currentTarget(history, "2026-10-31")).toBe(50);
    expect(currentTarget(history, "2026-11-01")).toBe(60);
  });
});

describe("the recruitment funnel", () => {
  const c = (over: Partial<Parameters<typeof funnelLevel>[0]> = {}) => ({ stage: "APPLIED", hasInterview: false, offerSent: false, offerAccepted: false, ...over });

  it("puts each candidate at the furthest step the records show: applied, interviewed, offered, accepted, hired", () => {
    expect(funnelLevel(c())).toBe(0);
    expect(funnelLevel(c({ hasInterview: true }))).toBe(1);
    expect(funnelLevel(c({ stage: "INTERVIEW" }))).toBe(1);
    expect(funnelLevel(c({ hasInterview: true, offerSent: true }))).toBe(2);
    expect(funnelLevel(c({ stage: "OFFER" }))).toBe(2);
    expect(funnelLevel(c({ hasInterview: true, offerSent: true, offerAccepted: true }))).toBe(3);
    expect(funnelLevel(c({ stage: "HIRED" }))).toBe(4);
  });

  it("never lets a later step have more people than an earlier one: someone at a step has been through every step before it", () => {
    const people = [c(), c({ hasInterview: true }), c({ offerAccepted: true }), c({ stage: "HIRED" }), c({ stage: "REJECTED", hasInterview: true })];
    const f = funnelStages(people);
    expect(f.map((x) => x.key)).toEqual(["applied", "interviewed", "offered", "accepted", "hired"]);
    expect(f.map((x) => x.count)).toEqual([5, 4, 2, 2, 1]);
    for (let i = 1; i < f.length; i++) expect(f[i].count).toBeLessThanOrEqual(f[i - 1].count);
  });

  it("an empty list gives five zeros", () => {
    expect(funnelStages([]).map((x) => x.count)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("ageing", () => {
  it("puts days open into 0 to 30, 31 to 60, 61 to 90 and over 90", () => {
    expect([...AGE_BANDS]).toEqual(["0 to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"]);
    expect([0, 30].map(ageBand)).toEqual(["0 to 30 days", "0 to 30 days"]);
    expect([31, 60].map(ageBand)).toEqual(["31 to 60 days", "31 to 60 days"]);
    expect([61, 90].map(ageBand)).toEqual(["61 to 90 days", "61 to 90 days"]);
    expect([91, 400].map(ageBand)).toEqual(["Over 90 days", "Over 90 days"]);
    expect(ageBand(-4)).toBe("0 to 30 days"); // a date in the future is not older than nothing
  });
});

describe("what a recruitment cost can be", () => {
  it("is one of seven categories, each with a plain label; staff time and salaries are not among them", () => {
    expect([...COST_CATEGORIES]).toEqual(["AGENCY_FEE", "JOB_ADVERT", "ASSESSMENT", "VETTING_CHECK", "REFERRAL_BONUS", "TRAVEL_RELOCATION", "OTHER"]);
    for (const k of COST_CATEGORIES) expect(COST_CATEGORY_LABELS[k].length).toBeGreaterThan(3);
    expect(COST_CATEGORIES.join(" ")).not.toMatch(/SALARY|STAFF|TIME/);
  });
});
