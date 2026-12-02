import { describe, expect, it } from "vitest";
import { checkValues, differencesText, POLICY_VALUE_FIELDS, validateApprovedValues, type ActualSources } from "@/lib/policy-values";

/** Legal governance, PIECE G3: the approved values of a policy and how they are compared with what is configured. Pure: no company, no database. The figures are invented examples. */
const P2_OK = { hourlyLeavePct: 2.5, hourlyLeaveBasis: "BASIC" };
const P3_OK = { hourlyAverageBasis: "GROSS_EARNINGS", hourlyAverageMonths: 3, hourlyAverageWeekday: true, hourlyAverageWeekend: true, hourlyAverageHoliday: true };

describe("which settings each policy's review approves", () => {
  it("P1, P2, P3, P4 and P6 are settings; P5 and P7 have none", () => {
    expect(POLICY_VALUE_FIELDS.P1.map((f) => f.key)).toEqual(["sickDaysPerYear"]);
    expect(POLICY_VALUE_FIELDS.P2.map((f) => f.key)).toEqual(["hourlyLeavePct", "hourlyLeaveBasis"]);
    expect(POLICY_VALUE_FIELDS.P3.map((f) => f.key)).toEqual(["hourlyAverageBasis", "hourlyAverageMonths", "hourlyAverageWeekday", "hourlyAverageWeekend", "hourlyAverageHoliday"]);
    expect(POLICY_VALUE_FIELDS.P4.map((f) => f.key)).toEqual(["eligibilityMonths"]);
    expect(POLICY_VALUE_FIELDS.P6.map((f) => f.key)).toEqual(["maxDeductionPctOfGross"]);
    expect(POLICY_VALUE_FIELDS.P5).toEqual([]);
    expect(POLICY_VALUE_FIELDS.P7).toEqual([]);
  });
});

describe("recording the approved values with a review", () => {
  it("accepts every value of an approving review and keeps them as numbers, booleans and words", () => {
    expect(validateApprovedValues("P2", "APPROVED_AS_BUILT", P2_OK)).toEqual({ values: P2_OK, problems: [] });
    expect(validateApprovedValues("P3", "APPROVED_WITH_AMENDMENTS", P3_OK)).toEqual({ values: P3_OK, problems: [] });
    expect(validateApprovedValues("P1", "APPROVED_AS_BUILT", { sickDaysPerYear: 5 }).values).toEqual({ sickDaysPerYear: 5 });
  });

  it("accepts the text a form sends: '2.50' becomes 2.5, 'true' and 'on' become true", () => {
    expect(validateApprovedValues("P2", "APPROVED_AS_BUILT", { hourlyLeavePct: "2.50", hourlyLeaveBasis: "BASIC" }).values).toEqual(P2_OK);
    const r = validateApprovedValues("P3", "APPROVED_AS_BUILT", { ...P3_OK, hourlyAverageMonths: "3", hourlyAverageWeekend: "on", hourlyAverageHoliday: "false" });
    expect(r.problems).toEqual([]);
    expect(r.values).toMatchObject({ hourlyAverageMonths: 3, hourlyAverageWeekend: true, hourlyAverageHoliday: false });
  });

  it("refuses an approving review with a value missing, naming it", () => {
    const r = validateApprovedValues("P2", "APPROVED_AS_BUILT", { hourlyLeavePct: 2.5 });
    expect(r.values).toBeNull();
    expect(r.problems.join(" ")).toMatch(/Leave pay basis/);
    expect(validateApprovedValues("P1", "APPROVED_WITH_AMENDMENTS", {}).problems.join(" ")).toMatch(/Paid sick days a year/);
    expect(validateApprovedValues("P4", "APPROVED_AS_BUILT", undefined).problems.length).toBe(1);
  });

  it("refuses values that cannot be right", () => {
    const bad = (ref: "P1" | "P2" | "P3" | "P4" | "P6", v: Record<string, unknown>) => validateApprovedValues(ref, "APPROVED_AS_BUILT", v).problems.join(" ");
    expect(bad("P1", { sickDaysPerYear: 2.5 })).toMatch(/whole number/);
    expect(bad("P1", { sickDaysPerYear: -1 })).toMatch(/Paid sick days a year/);
    expect(bad("P2", { ...P2_OK, hourlyLeavePct: 101 })).toMatch(/between 0 and 100/);
    expect(bad("P2", { ...P2_OK, hourlyLeavePct: 2.555 })).toMatch(/two decimal places/);
    expect(bad("P2", { ...P2_OK, hourlyLeaveBasis: "SOME" })).toMatch(/Leave pay basis/);
    expect(bad("P3", { ...P3_OK, hourlyAverageMonths: 25 })).toMatch(/Months averaged/);
    expect(bad("P3", { ...P3_OK, hourlyAverageWeekday: "maybe" })).toMatch(/Weekday hours count/);
    expect(bad("P4", { eligibilityMonths: "twelve" })).toMatch(/Months of service/);
    expect(bad("P6", { maxDeductionPctOfGross: 150 })).toMatch(/between 0 and 100/);
  });

  it("refuses a value that is not one of the policy's settings", () => {
    expect(validateApprovedValues("P1", "APPROVED_AS_BUILT", { sickDaysPerYear: 5, extra: 1 }).problems.join(" ")).toMatch(/extra/);
  });

  it("takes no values for a policy with no settings (P5, P7), approved as built or amended", () => {
    expect(validateApprovedValues("P5", "APPROVED_AS_BUILT", undefined)).toEqual({ values: null, problems: [] });
    expect(validateApprovedValues("P7", "APPROVED_WITH_AMENDMENTS", {})).toEqual({ values: null, problems: [] });
    expect(validateApprovedValues("P5", "APPROVED_AS_BUILT", { x: 1 }).problems.join(" ")).toMatch(/no setting/);
  });

  it("takes no values with a conflict (nothing was approved) or any other outcome", () => {
    expect(validateApprovedValues("P2", "CONFLICT", undefined)).toEqual({ values: null, problems: [] });
    expect(validateApprovedValues("P2", "CONFLICT", P2_OK).problems.join(" ")).toMatch(/nothing was approved/);
  });
});

describe("comparing the approved values with what is configured", () => {
  const sourcesP2 = (pct: number | null, basis: string | null = "BASIC"): ActualSources => ({
    hourlyLeavePct: [{ where: "payroll rule 2026.1", value: pct }],
    hourlyLeaveBasis: [{ where: "payroll rule 2026.1", value: basis }],
  });

  it("says there is nothing to compare for a policy with no settings", () => {
    expect(checkValues("P5", null, {})).toEqual({ state: "NO_SETTINGS", differences: [] });
  });

  it("says the values were not recorded when the review has none, or lacks one", () => {
    expect(checkValues("P2", null, sourcesP2(2.5)).state).toBe("MISSING");
    expect(checkValues("P2", { hourlyLeavePct: 2.5 }, sourcesP2(2.5)).state).toBe("MISSING");
  });

  it("matches when every configured value is the approved one (2.5 is 2.50)", () => {
    expect(checkValues("P2", P2_OK, sourcesP2(2.5))).toEqual({ state: "MATCH", differences: [] });
    expect(checkValues("P2", { hourlyLeavePct: 2.5, hourlyLeaveBasis: "BASIC" }, sourcesP2(2.5000001)).state).toBe("MATCH");
  });

  it("differs when a configured value is not the approved one, and says which, where, what was approved and what is set", () => {
    const r = checkValues("P2", P2_OK, sourcesP2(3));
    expect(r.state).toBe("DIFFERENT");
    expect(r.differences).toEqual([{ key: "hourlyLeavePct", label: "Leave pay percentage", where: "payroll rule 2026.1", approved: "2.5%", actual: "3%" }]);
    expect(checkValues("P2", P2_OK, sourcesP2(2.5, "ALL_PAY")).differences[0]).toMatchObject({ key: "hourlyLeaveBasis", approved: "the Basic part of the pay", actual: "all pay for hours worked" });
  });

  it("differs when ANY version or contract in the scope differs, listing only the ones that do", () => {
    const sources: ActualSources = {
      hourlyLeavePct: [
        { where: "payroll rule 2026.1", value: 2.5 },
        { where: "payroll rule 2027.1 (from 2027-01-01)", value: 3 },
        { where: "contract rate ABC-001, Security Guard", value: 5 },
      ],
      hourlyLeaveBasis: [{ where: "payroll rule 2026.1", value: "BASIC" }],
    };
    const r = checkValues("P2", P2_OK, sources);
    expect(r.state).toBe("DIFFERENT");
    expect(r.differences.map((x) => x.where)).toEqual(["payroll rule 2027.1 (from 2027-01-01)", "contract rate ABC-001, Security Guard"]);
  });

  it("differs when there is nothing configured to compare (no payroll rule, or a value not set)", () => {
    expect(checkValues("P2", P2_OK, { hourlyLeavePct: [], hourlyLeaveBasis: [] }).differences.map((x) => x.actual)).toEqual(["not set", "not set"]);
    expect(checkValues("P2", P2_OK, sourcesP2(null)).state).toBe("DIFFERENT");
  });

  it("compares words and yes or no values as they are", () => {
    const sources: ActualSources = {
      hourlyAverageBasis: [{ where: "payroll rule 2026.1", value: "HOURS_AT_WEEKDAY_RATE" }],
      hourlyAverageMonths: [{ where: "payroll rule 2026.1", value: 3 }],
      hourlyAverageWeekday: [{ where: "payroll rule 2026.1", value: true }],
      hourlyAverageWeekend: [{ where: "payroll rule 2026.1", value: false }],
      hourlyAverageHoliday: [{ where: "payroll rule 2026.1", value: true }],
    };
    const r = checkValues("P3", P3_OK, sources);
    expect(r.differences.map((x) => x.key)).toEqual(["hourlyAverageBasis", "hourlyAverageWeekend"]);
    expect(r.differences[1]).toMatchObject({ approved: "yes", actual: "no" });
  });
});

describe("the sentence that says what differs", () => {
  const diff = (n: number) => ({ key: "k", label: `Setting ${n}`, where: `rule ${n}`, approved: "1", actual: "2" });
  it("names up to three differences and counts the rest", () => {
    expect(differencesText([diff(1)])).toBe("Setting 1 is 2 in rule 1 (approved: 1).");
    const t = differencesText([diff(1), diff(2), diff(3), diff(4), diff(5)]);
    expect(t).toContain("Setting 3 is 2 in rule 3");
    expect(t).not.toContain("Setting 4");
    expect(t).toMatch(/and 2 more/);
  });
});
