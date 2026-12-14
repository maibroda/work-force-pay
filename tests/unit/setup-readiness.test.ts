import { describe, expect, it } from "vitest";
import { covers, setupItems, setupReady, setupRefusal, startParam, startingPayrollRule, type SetupKind, type Span } from "@/lib/payroll/setup-readiness";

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
    expect(by.PAYROLL.text).toMatch(/next one starts on 01 Dec 2026.*ask support/);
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
