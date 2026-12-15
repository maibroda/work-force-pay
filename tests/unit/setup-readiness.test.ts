import { describe, expect, it } from "vitest";
import { coverageGap, covers, fillProblem, nearestVersion, setupItems, setupReady, setupRefusal, startParam, startingPayrollRule, type SetupKind, type Span } from "@/lib/payroll/setup-readiness";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const span = (from: string, to: string | null = null, active = true): Span => ({ from: d(from), to: to ? d(to) : null, active });
const all = (s: Partial<Record<SetupKind, Span[]>>): Record<SetupKind, Span[]> => ({ TAX: [], PENSION: [], PAYROLL: [], EMPLOYER_COST: [], ...s });
const JULY_END = d("2026-07-31");

describe("which rule books cover a payroll date", () => {
  it("covers a date inside a version, on its first day and on its last day, and not outside", () => {
    expect(covers(span("2026-01-01", "2026-06-30"), d("2026-01-01"))).toBe(true);
    expect(covers(span("2026-01-01", "2026-06-30"), d("2026-06-30"))).toBe(true);
    expect(covers(span("2026-01-01", "2026-06-30"), d("2026-07-01"))).toBe(false);
    expect(covers(span("2026-08-01"), d("2026-07-31"))).toBe(false);
    expect(covers(span("2026-01-01"), d("2030-01-01"))).toBe(true);
  });

  it("reports all four missing for a company that has set up nothing, each with a place to go", () => {
    const items = setupItems(all({}), JULY_END);
    expect(items.map((i) => [i.kind, i.state])).toEqual([["TAX", "MISSING"], ["PENSION", "MISSING"], ["PAYROLL", "MISSING"], ["EMPLOYER_COST", "MISSING"]]);
    expect(items.map((i) => i.href)).toEqual(["/settings/statutory", "/settings/statutory", "/settings/payroll-rules", "/settings/employer-costs"]);
    expect(setupReady(items)).toBe(false);
  });

  it("is ready when all four cover the date", () => {
    const items = setupItems(all({ TAX: [span("2020-01-01")], PENSION: [span("2020-01-01")], PAYROLL: [span("2020-01-01")], EMPLOYER_COST: [span("2020-01-01")] }), JULY_END);
    expect(items.every((i) => i.state === "OK")).toBe(true);
    expect(setupReady(items)).toBe(true);
    expect(setupRefusal(items, "2026-07", JULY_END)).toBeNull();
  });

  it("tells a rule that starts later from one that has ended, from a gap, and from a switched-off PAYE rule", () => {
    const items = setupItems(
      all({ PAYROLL: [span("2026-12-01")], EMPLOYER_COST: [span("2020-01-01", "2026-03-31")], PENSION: [span("2020-01-01", "2026-03-31"), span("2026-09-01")], TAX: [span("2020-01-01", null, false)] }),
      JULY_END,
    );
    const by = Object.fromEntries(items.map((i) => [i.kind, i]));
    expect(by.PAYROLL.state).toBe("STARTS_LATER");
    expect(by.PAYROLL.text).toMatch(/no version covers 31 Jul 2026 onwards|no version covers .* to 30 Nov 2026; the next one starts on 01 Dec 2026/);
    expect(by.PAYROLL.gap).toEqual({ from: d("2026-07-31"), to: d("2026-11-30") });
    expect(by.PAYROLL.fixHref).toBe("/settings/payroll-rules?start=2026-07-31&end=2026-11-30");
    expect(by.EMPLOYER_COST.state).toBe("ENDED");
    expect(by.EMPLOYER_COST.text).toMatch(/ended on 31 Mar 2026/);
    expect(by.PENSION.state).toBe("STARTS_LATER"); // a gap between two versions
    expect(by.TAX.state).toBe("INACTIVE");
  });

  it("names every problem in one refusal: what happened, why, what to do and where", () => {
    const items = setupItems(all({ TAX: [span("2020-01-01")], PENSION: [span("2020-01-01")] }), JULY_END);
    const text = setupRefusal(items, "2026-07", JULY_END)!;
    expect(text).toMatch(/^Payroll for 2026-07 cannot start: 2 of the 4 rule books it needs are not in place on 31 Jul 2026/);
    expect(text).toMatch(/Payroll rule: none has been set up.*Settings, Payroll rules/);
    expect(text).toMatch(/Employer cost rule: none has been set up.*Settings, Employer cost rules/);
    expect(text).not.toMatch(/PAYE tax rule|Pension rule/);
    expect(text).toMatch(/run the payroll again\.$/);
  });

  it("uses the singular for one problem", () => {
    const items = setupItems(all({ TAX: [span("2020-01-01")], PENSION: [span("2020-01-01")], EMPLOYER_COST: [span("2020-01-01")] }), JULY_END);
    expect(setupRefusal(items, null, JULY_END)).toMatch(/^A payroll ending 31 Jul 2026 cannot start: 1 of the 4 rule books it needs is not in place/);
  });
});

describe("the starting values shown to a company with no payroll rule", () => {
  it("leaves the policy figures blank and fills only the neutral ones", () => {
    const s = startingPayrollRule(2.5);
    expect(s.defaultOperativeSharePct).toBeUndefined();
    expect(s.backOfficeChargePct).toBeUndefined();
    expect(s.maxOvertimeHoursPerMonth).toBeUndefined();
    expect(s).toMatchObject({ prorationBasis: "CALENDAR_DAYS", standardHoursPerDay: 8, overtimeMultiplier: 1.5, maxDeductionPctOfGross: 33.33, minTakeHomePctOfGross: 0, nhfEmployeeRatePct: 2.5, hourlyLeavePct: 0, requirePayeState: false });
  });
  it("accepts a start date only when it is a real calendar date", () => {
    expect(startParam("2026-07-01")).toBe("2026-07-01");
    for (const bad of [undefined, "", "2026-7-1", "2026-02-30", "x", "2026-07-01T00:00", "<script>"]) expect(startParam(bad)).toBeUndefined();
  });
});

describe("the exact dates no version covers", () => {
  it("is null when a version covers the date", () => {
    expect(coverageGap([span("2020-01-01")], d("2026-07-31"))).toBeNull();
  });
  it("runs from the day after the previous version ended to the day before the next one starts", () => {
    expect(coverageGap([span("2020-01-01", "2026-03-31"), span("2026-09-01")], d("2026-07-31"))).toEqual({ from: d("2026-04-01"), to: d("2026-08-31") });
  });
  it("never starts before the first day that may still be changed (the floor)", () => {
    expect(coverageGap([span("2020-01-01", "2026-03-31"), span("2026-09-01")], d("2026-07-31"), d("2026-07-01"))).toEqual({ from: d("2026-07-01"), to: d("2026-08-31") });
  });
  it("with nothing before it, starts at the floor, or at the date itself with no floor", () => {
    expect(coverageGap([span("2026-12-01")], d("2026-07-31"), d("2026-07-01"))).toEqual({ from: d("2026-07-01"), to: d("2026-11-30") });
    expect(coverageGap([span("2026-12-01")], d("2026-07-31"))).toEqual({ from: d("2026-07-31"), to: d("2026-11-30") });
  });
  it("has no end when no later version exists: the new version simply follows the last one", () => {
    expect(coverageGap([span("2020-01-01", "2026-03-31")], d("2026-07-31"))).toEqual({ from: d("2026-04-01"), to: null });
  });
  it("the Payroll setup items carry the exact dates and a link that opens the form with them", () => {
    const items = setupItems(all({ TAX: [span("2020-01-01")], PENSION: [span("2020-01-01", "2026-03-31"), span("2026-09-01")], PAYROLL: [span("2020-01-01")], EMPLOYER_COST: [span("2020-01-01")] }), JULY_END, d("2026-07-01"));
    const p = items.find((i) => i.kind === "PENSION")!;
    expect(p.gap).toEqual({ from: d("2026-07-01"), to: d("2026-08-31") });
    expect(p.fixHref).toBe("/settings/statutory?start=2026-07-01&end=2026-08-31");
    expect(p.text).toMatch(/no version covers 01 Jul 2026 to 31 Aug 2026; the next one starts on 01 Sep(t)? 2026/);
  });
});

describe("whether a version added to fill a gap fits", () => {
  const existing = [{ label: "payroll rule version 1", from: d("2020-01-01"), to: d("2026-03-31") as Date | null }, { label: "payroll rule version 2", from: d("2026-09-01"), to: null as Date | null }];
  const frozen = [{ name: "2026-03", start: d("2026-03-01"), end: d("2026-03-31") }];
  it("fits exactly in the uncovered dates", () => {
    expect(fillProblem(existing, [], d("2026-04-01"), d("2026-08-31"))).toBeNull();
    expect(fillProblem(existing, [], d("2026-05-01"), d("2026-05-01"))).toBeNull();
  });
  it("is refused when it ends before it starts", () => {
    expect(fillProblem(existing, [], d("2026-05-02"), d("2026-05-01"))).toMatch(/before the start date/);
  });
  it("is refused when it overlaps an existing version by even one day, naming the version", () => {
    expect(fillProblem(existing, [], d("2026-04-01"), d("2026-09-01"))).toMatch(/overlap payroll rule version 2/);
    expect(fillProblem(existing, [], d("2026-03-31"), d("2026-08-31"))).toMatch(/overlap payroll rule version 1/);
    expect(fillProblem(existing, [], d("2026-04-01"), d("2026-12-31"))).toMatch(/overlap payroll rule version 2/);
  });
  it("is refused when it reaches a period whose payroll is already approved or locked, saying where it may start", () => {
    const p = fillProblem([], frozen, d("2026-02-15"), d("2026-04-30"));
    expect(p).toMatch(/include 2026-03.*already approved or locked.*start the new version on 01 Apr 2026 or later/);
    expect(fillProblem([], frozen, d("2026-04-01"), d("2026-04-30"))).toBeNull();
  });
});

describe("the version whose values a gap-filling version starts from", () => {
  const v = (from: string, to: string | null) => ({ effectiveFrom: d(from), effectiveTo: to ? d(to) : null, id: from });
  it("is the one that ended just before the gap, else the one that starts just after it, else none", () => {
    expect(nearestVersion([v("2020-01-01", "2026-03-31"), v("2026-09-01", null)], d("2026-04-01"))?.id).toBe("2020-01-01");
    expect(nearestVersion([v("2020-01-01", "2023-12-31"), v("2024-01-01", "2026-03-31"), v("2026-09-01", null)], d("2026-04-01"))?.id).toBe("2024-01-01");
    expect(nearestVersion([v("2026-12-01", null)], d("2026-07-01"))?.id).toBe("2026-12-01");
    expect(nearestVersion([], d("2026-07-01"))).toBeNull();
  });
});
