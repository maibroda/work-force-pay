import { describe, expect, it } from "vitest";
import {
  BENEFIT_CATEGORIES,
  BENEFIT_CATEGORY_LABELS,
  HR_INVESTMENT_METRIC_IDS,
  HR_INVESTMENT_REGISTRY,
  INITIATIVE_METRICS,
  NO_CAUSE_NOTE,
  baselineMonthFor,
  initiativeProgress,
  investmentPerHead,
  investmentShare,
  investmentTotal,
  parseTargetValue,
  startAllowed,
} from "@/lib/hr-investment";
import { asKobo, koboToNumber } from "@/lib/money-exact";
import { METRIC_IDS } from "@/lib/hr-metrics";

/**
 * HR analytics, PIECE A6 (the founder's choices of 2026-12-03): workforce cost and HR investment. HR investment is the benefit costs HR records, plus approved training costs, plus recruitment costs; salaries and
 * statutory pay stay in workforce cost. An HR initiative is measured by a system figure, with a baseline frozen when it is created; the page shows figures side by side and proves nothing about cause.
 */
describe("the HR investment registry", () => {
  it("is separate from the executive dashboard's four metrics", () => {
    for (const id of HR_INVESTMENT_METRIC_IDS) expect((METRIC_IDS as readonly string[]).includes(id)).toBe(false);
  });

  it("gives every figure a written formula, a source, a denominator and the rules that make it unreliable", () => {
    for (const id of HR_INVESTMENT_METRIC_IDS) {
      const m = HR_INVESTMENT_REGISTRY[id];
      expect(m.id).toBe(id);
      expect(m.formula.length).toBeGreaterThan(40);
      expect(m.source.length).toBeGreaterThan(10);
      expect(m.denominator.length).toBeGreaterThan(5);
      expect(m.qualityRules.length).toBeGreaterThan(0);
    }
  });

  it("is neutral: spending more or less is not better or worse by itself, so none has a target", () => {
    for (const id of HR_INVESTMENT_METRIC_IDS) expect(HR_INVESTMENT_REGISTRY[id].betterWhen, id).toBe("neutral");
  });

  it("says that salaries and statutory pay are not counted", () => {
    expect(HR_INVESTMENT_REGISTRY["hr-investment"].formula).toMatch(/salar/i);
  });
});

describe("benefit cost categories", () => {
  it("are the six the founder chose, each with a label", () => {
    expect([...BENEFIT_CATEGORIES]).toEqual(["HEALTH_COVER", "GROUP_LIFE", "WELFARE_SUPPORT", "WELLNESS", "STAFF_EVENTS", "OTHER"]);
    for (const c of BENEFIT_CATEGORIES) expect(BENEFIT_CATEGORY_LABELS[c].length).toBeGreaterThan(3);
  });
});

describe("the HR investment total", () => {
  it("adds the benefits, the approved training cost and the recruitment cost, exactly in kobo", () => {
    const t = investmentTotal({ benefits: asKobo(100_000_050), training: asKobo(25_000_025), recruitment: asKobo(1) });
    expect(koboToNumber(t!)).toBe(1250000.76);
  });

  it("counts what exists: a source with nothing recorded adds nothing, and is not a zero", () => {
    expect(investmentTotal({ benefits: asKobo(500), training: null, recruitment: null })).toBe(500);
    expect(investmentTotal({ benefits: null, training: asKobo(700), recruitment: asKobo(300) })).toBe(1000);
  });

  it("gives no figure when nothing at all was recorded, never a zero", () => {
    expect(investmentTotal({ benefits: null, training: null, recruitment: null })).toBeNull();
  });

  it("keeps a recorded zero as a figure (a month with a net of zero is not a month with nothing)", () => {
    expect(investmentTotal({ benefits: asKobo(0), training: null, recruitment: null })).toBe(0);
  });
});

describe("investment per employee and as a share of workforce cost", () => {
  it("divides by the average of the opening and closing direct headcount, in kobo, rounded half up once", () => {
    // 100.00 over (1 + 2) / 2 = 1.5 -> 66.67
    expect(koboToNumber(investmentPerHead(asKobo(10_000), 1, 2)!)).toBe(66.67);
    // 3 kobo over an average of 2 = 1.5 -> 2
    expect(investmentPerHead(asKobo(3), 2, 2)).toBe(2);
  });

  it("gives no figure when nobody was on the register at either end", () => {
    expect(investmentPerHead(asKobo(10_000), 0, 0)).toBeNull();
  });

  it("is a percentage of workforce cost to one decimal, half up, with no floating point", () => {
    expect(investmentShare(asKobo(1_250_000), asKobo(10_000_000))).toBe(12.5);
    expect(investmentShare(asKobo(1), asKobo(16))).toBe(6.3); // 6.25 -> half up
    expect(investmentShare(asKobo(1), asKobo(3))).toBe(33.3);
  });

  it("copes with very large amounts without losing a kobo", () => {
    // ₦90 billion of cost, ₦9 billion of investment: 10.0%
    expect(investmentShare(asKobo(900_000_000_000), asKobo(9_000_000_000_000))).toBe(10);
  });

  it("gives no figure when there is no workforce cost to divide by", () => {
    expect(investmentShare(asKobo(100), asKobo(0))).toBeNull();
  });
});

describe("the figures an initiative can be measured by", () => {
  it("are the figures that have a better direction and can be worked out, from the executive, recruitment and productivity pages", () => {
    const ids = INITIATIVE_METRICS.map((m) => m.id);
    for (const id of ["turnover", "revenue", "time-to-fill", "time-to-hire", "cost-per-hire", "offer-acceptance-rate", "post-coverage", "attendance-rate", "absenteeism-rate", "revenue-per-employee", "revenue-per-deployed-operative"]) {
      expect(ids, id).toContain(id);
    }
  });

  it("leave out neutral figures (headcount, workforce cost, overtime), shift fulfilment, and the HR investment figures themselves", () => {
    const ids = INITIATIVE_METRICS.map((m) => m.id);
    for (const id of ["headcount", "workforce-cost", "overtime-hours", "shift-fulfilment", ...HR_INVESTMENT_METRIC_IDS]) expect(ids, id).not.toContain(id);
  });

  it("carry the direction and a target unit (percent, naira or days)", () => {
    for (const m of INITIATIVE_METRICS) {
      expect(["higher", "lower"], m.id).toContain(m.betterWhen);
      expect(["percent", "naira", "days"], m.id).toContain(m.unit);
    }
    expect(INITIATIVE_METRICS.find((m) => m.id === "absenteeism-rate")).toMatchObject({ betterWhen: "lower", unit: "percent", source: "productivity" });
    expect(INITIATIVE_METRICS.find((m) => m.id === "time-to-fill")).toMatchObject({ betterWhen: "lower", unit: "days", source: "recruitment" });
    expect(INITIATIVE_METRICS.find((m) => m.id === "turnover")).toMatchObject({ source: "executive" });
  });
});

describe("the baseline month and when an initiative may start", () => {
  it("is the month before the month the initiative starts in", () => {
    expect(baselineMonthFor("2026-10-15")).toBe("2026-09");
    expect(baselineMonthFor("2026-01-01")).toBe("2025-12");
  });

  it("allows a start up to the end of the current month, so the baseline month is always a complete one", () => {
    expect(startAllowed("2026-10-15", "2026-10-20")).toBe(true);
    expect(startAllowed("2026-10-31", "2026-10-20")).toBe(true);
    expect(startAllowed("2026-09-01", "2026-10-20")).toBe(true);
    expect(startAllowed("2026-11-01", "2026-10-20")).toBe(false);
  });
});

describe("an initiative's progress", () => {
  it("compares the figure now with its baseline and with the target, in the metric's direction, and says nothing about cause", () => {
    // absenteeism: lower is better. Baseline 25, now 20, target 15
    const p = initiativeProgress({ baseline: 25, actual: 20, target: 15, betterWhen: "lower" });
    expect(p.movement).toBe(-5);
    expect(p.movementStatus).toBe("BETTER");
    expect(p.targetStatus).toBe("MISSES");
  });

  it("meets the target when the figure is at or past it, either direction", () => {
    expect(initiativeProgress({ baseline: 25, actual: 15, target: 15, betterWhen: "lower" }).targetStatus).toBe("MEETS");
    expect(initiativeProgress({ baseline: 60, actual: 82.5, target: 80, betterWhen: "higher" }).targetStatus).toBe("MEETS");
    expect(initiativeProgress({ baseline: 60, actual: 58, target: 80, betterWhen: "higher" })).toMatchObject({ movement: -2, movementStatus: "WORSE", targetStatus: "MISSES" });
  });

  it("has no movement when there is no baseline, and no comparison when there is no figure now", () => {
    expect(initiativeProgress({ baseline: null, actual: 20, target: 15, betterWhen: "lower" })).toMatchObject({ movement: null, movementStatus: "UNKNOWN", targetStatus: "MISSES" });
    expect(initiativeProgress({ baseline: 25, actual: null, target: 15, betterWhen: "lower" })).toMatchObject({ movement: null, movementStatus: "UNKNOWN", targetStatus: "UNKNOWN" });
  });

  it("is always shown with a note that the figures prove nothing about cause", () => {
    expect(NO_CAUSE_NOTE).toMatch(/no proof/i);
    expect(NO_CAUSE_NOTE).toMatch(/cause/i);
  });
});

describe("a target number", () => {
  it("must be positive, with at most two decimals, and no more than 100 for a percentage", () => {
    expect(parseTargetValue("25", "percent")).toEqual({ text: "25" });
    expect(parseTargetValue(12.5, "days")).toEqual({ text: "12.5" });
    expect(parseTargetValue("300000.25", "naira")).toEqual({ text: "300000.25" });
    expect(parseTargetValue("0", "percent")).toHaveProperty("error");
    expect(parseTargetValue("-3", "days")).toHaveProperty("error");
    expect(parseTargetValue("1.234", "days")).toHaveProperty("error");
    expect(parseTargetValue("abc", "naira")).toHaveProperty("error");
    expect(parseTargetValue("100.5", "percent")).toHaveProperty("error");
    expect(parseTargetValue("100", "percent")).toEqual({ text: "100" });
  });
});
