import { describe, expect, it } from "vitest";
import {
  compareValues,
  defaultMonth,
  headcountOn,
  leaverTypeOf,
  METRIC_IDS,
  METRIC_REGISTRY,
  monthBounds,
  monthsEndingAt,
  parseMonth,
  previousMonth,
  statusWithoutExitDate,
  typeOn,
  type MetricContract,
  type MetricEmployee,
} from "@/lib/hr-metrics";

/**
 * HR analytics, PIECE A1 (docs/plans/hr-analytics-plan.md; the founder's choices of 2026-12-03): the metric registry and the pure rules behind the executive dashboard's headcount, turnover, workforce cost and revenue cards. Pure: no database. The employees and
 * contracts below are invented. A card built on missing data says so and shows no number: nothing here invents a figure.
 */
const emp = (id: string, employmentDate: string, over: Partial<MetricEmployee> = {}): MetricEmployee => ({ id, employmentDate, exitDate: null, status: "ACTIVE", ...over });
const ct = (employeeId: string, type: string, startDate: string, endDate: string | null = null): MetricContract => ({ employeeId, type, startDate, endDate });

describe("the metric registry", () => {
  it("defines the four metrics of piece A1, each with a formula, its source, its denominator and its data-quality rules, so every card can show its definition", () => {
    expect([...METRIC_IDS]).toEqual(["headcount", "turnover", "workforce-cost", "revenue"]);
    for (const id of METRIC_IDS) {
      const m = METRIC_REGISTRY[id];
      expect(m.id).toBe(id);
      expect(m.name.length).toBeGreaterThan(3);
      expect(m.formula.length).toBeGreaterThan(20);
      expect(m.source.length).toBeGreaterThan(5);
      expect(m.denominator.length).toBeGreaterThan(3);
      expect(m.qualityRules.length).toBeGreaterThan(0);
    }
  });

  it("states the founder's definitions in words: direct employees only, voluntary includes retirement, cost is earnings plus employer pension and statutory costs and never deductions, revenue is invoiced and excludes VAT", () => {
    expect(METRIC_REGISTRY.headcount.formula).toMatch(/permanent, fixed-term, probation and casual/i);
    expect(METRIC_REGISTRY.headcount.formula).toMatch(/consultants and interns/i);
    expect(METRIC_REGISTRY.turnover.formula).toMatch(/average headcount/i);
    expect(METRIC_REGISTRY.turnover.formula).toMatch(/\(opening \+ closing\) \/ 2/i);
    expect(METRIC_REGISTRY["workforce-cost"].formula).toMatch(/employer pension/i);
    expect(METRIC_REGISTRY["workforce-cost"].formula).toMatch(/never.*deductions|not.*deductions/i);
    expect(METRIC_REGISTRY["workforce-cost"].formula).toMatch(/approved|locked|paid/i);
    expect(METRIC_REGISTRY.revenue.formula).toMatch(/excluding VAT|excludes VAT|before VAT/i);
  });

  it("says which way is better for turnover (lower) and revenue (higher), and takes no side for headcount and cost", () => {
    expect(METRIC_REGISTRY.turnover.betterWhen).toBe("lower");
    expect(METRIC_REGISTRY.revenue.betterWhen).toBe("higher");
    expect(METRIC_REGISTRY.headcount.betterWhen).toBe("neutral");
    expect(METRIC_REGISTRY["workforce-cost"].betterWhen).toBe("neutral");
  });

  it("never claims a cause or a target", () => {
    const text = JSON.stringify(METRIC_REGISTRY);
    expect(text).not.toMatch(/\bcaused\b|\bproves\b|\bon target\b|\bon track\b/i);
  });
});

describe("months", () => {
  it("reads a month and refuses anything that is not a real one", () => {
    expect(parseMonth("2026-11")).toBe("2026-11");
    for (const bad of ["2026-13", "2026-00", "26-11", "2026/11", "november", "", undefined]) expect(parseMonth(bad as never)).toBeNull();
  });

  it("gives a month's first and last day, in a leap year too", () => {
    expect(monthBounds("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("finds the previous month across a year, and the months a trend covers, oldest first", () => {
    expect(previousMonth("2026-03")).toBe("2026-02");
    expect(previousMonth("2027-01")).toBe("2026-12");
    expect(monthsEndingAt("2027-02", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("opens on the last COMPLETE month, because the current month has no final payroll yet", () => {
    expect(defaultMonth(new Date("2026-12-02T10:00:00Z"))).toBe("2026-11");
    expect(defaultMonth(new Date("2027-01-15T10:00:00Z"))).toBe("2026-12");
  });
});

describe("what kind of employee someone was on a date", () => {
  it("is the contract in effect that day: the latest one that had started and not ended", () => {
    const cs = [ct("a", "PROBATION", "2025-01-01", "2025-06-30"), ct("a", "PERMANENT", "2025-07-01")];
    expect(typeOn(cs, "2025-03-15")).toBe("PROBATION");
    expect(typeOn(cs, "2025-07-01")).toBe("PERMANENT");
    expect(typeOn(cs, "2026-12-31")).toBe("PERMANENT");
  });

  it("is unknown before any contract, after the last one ended, and when there is none: never guessed", () => {
    const cs = [ct("a", "FIXED_TERM", "2025-01-01", "2025-12-31")];
    expect(typeOn(cs, "2024-12-31")).toBe("UNKNOWN");
    expect(typeOn(cs, "2026-01-01")).toBe("UNKNOWN");
    expect(typeOn([], "2026-01-01")).toBe("UNKNOWN");
  });
});

describe("headcount on a date", () => {
  const employees = [
    emp("perm", "2020-01-01"),
    emp("fixed", "2024-01-01"),
    emp("prob", "2026-10-01"),
    emp("casual", "2025-01-01"),
    emp("consultant", "2025-01-01"),
    emp("intern", "2026-09-01"),
    emp("nocontract", "2023-01-01"),
    emp("left", "2021-01-01", { exitDate: "2026-06-30", status: "RESIGNED" }),
    emp("future", "2027-03-01"),
  ];
  const contracts = [
    ct("perm", "PERMANENT", "2020-01-01"),
    ct("fixed", "FIXED_TERM", "2024-01-01", "2027-12-31"),
    ct("prob", "PROBATION", "2026-10-01"),
    ct("casual", "CASUAL", "2025-01-01"),
    ct("consultant", "CONSULTANT", "2025-01-01"),
    ct("intern", "INTERNSHIP", "2026-09-01"),
    ct("left", "PERMANENT", "2021-01-01"),
  ];

  it("counts permanent, fixed-term, probation and casual employees as direct, and lists consultants and interns apart", () => {
    const h = headcountOn(employees, contracts, "2026-11-30");
    expect(h.direct).toBe(5); // perm, fixed, prob, casual, nocontract
    expect(h.separate).toBe(2); // consultant, intern
    expect(h.all).toBe(7);
  });

  it("counts an employee with no contract as direct but says so (unknown type), never silently", () => {
    expect(headcountOn(employees, contracts, "2026-11-30").unknownType).toBe(1);
  });

  it("leaves out people who have not started, and people who had left by that date (a person is gone ON their exit date, as in the Attrition report)", () => {
    expect(headcountOn(employees, contracts, "2026-06-29").all).toBe(headcountOn(employees, contracts, "2026-06-30").all + 1);
    expect(headcountOn(employees, contracts, "2026-11-30").all).toBe(7);
    expect(headcountOn([emp("x", "2026-12-01")], [], "2026-11-30").all).toBe(0);
  });

  it("does not count a person whose status says they left but who has no exit date (it cannot be placed in time), and counts them as a data problem", () => {
    const odd = [emp("a", "2020-01-01"), emp("b", "2020-01-01", { status: "TERMINATED" }), emp("c", "2020-01-01", { status: "RESIGNED", exitDate: "2026-05-01" })];
    expect(headcountOn(odd, [], "2026-11-30").all).toBe(1);
    expect(statusWithoutExitDate(odd)).toBe(1);
  });
});

describe("comparing a period with the one before", () => {
  it("gives the change, the percentage change and what it means for a metric where lower is better", () => {
    expect(compareValues(6, 8, "lower")).toEqual({ change: -2, changePct: -25, status: "BETTER" });
    expect(compareValues(9, 8, "lower")).toEqual({ change: 1, changePct: 12.5, status: "WORSE" });
    expect(compareValues(8, 8, "lower")).toEqual({ change: 0, changePct: 0, status: "UNCHANGED" });
  });

  it("reads revenue the other way, and takes no side for a neutral metric", () => {
    expect(compareValues(120, 100, "higher").status).toBe("BETTER");
    expect(compareValues(80, 100, "higher").status).toBe("WORSE");
    expect(compareValues(120, 100, "neutral").status).toBe("CHANGED");
    expect(compareValues(100, 100, "neutral").status).toBe("UNCHANGED");
  });

  it("shows no comparison when either figure is missing, and no percentage when the earlier one was zero (never infinity)", () => {
    expect(compareValues(null, 8, "lower")).toEqual({ change: null, changePct: null, status: "UNKNOWN" });
    expect(compareValues(8, null, "lower")).toEqual({ change: null, changePct: null, status: "UNKNOWN" });
    expect(compareValues(5, 0, "higher")).toEqual({ change: 5, changePct: null, status: "BETTER" });
    expect(compareValues(0, 0, "higher")).toEqual({ change: 0, changePct: null, status: "UNCHANGED" });
  });
});

describe("what kind of employee a leaver was", () => {
  it("is the contract in force on the last working day, or the day before when the contract ended with the job, and unknown when there was none", () => {
    expect(leaverTypeOf([ct("a", "PERMANENT", "2025-01-01")], "2026-10-15")).toBe("PERMANENT");
    // a fixed-term contract that ended ON the day before the last working day is still the leaver's type
    expect(leaverTypeOf([ct("a", "FIXED_TERM", "2025-01-01", "2026-10-14")], "2026-10-15")).toBe("FIXED_TERM");
    expect(leaverTypeOf([ct("a", "CONSULTANT", "2026-01-01", "2026-10-15")], "2026-10-15")).toBe("CONSULTANT");
    expect(leaverTypeOf([ct("a", "FIXED_TERM", "2025-01-01", "2026-10-01")], "2026-10-15")).toBe("UNKNOWN");
    expect(leaverTypeOf([], "2026-10-15")).toBe("UNKNOWN");
  });
});
