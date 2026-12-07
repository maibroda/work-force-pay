import { describe, expect, it } from "vitest";
import { checkCoverage, describeWindow, MAX_REQUIRED_COUNT, uncoveredWindows, validateRequirementCells, type CoverageEntry, type CoverageShift, type RequirementCell } from "@/lib/roster-coverage";

/**
 * D3 slice 3b: does a site's roster put enough people on each shift each day. It only ever warns: nothing here blocks or pays anything.
 * Dates used: 2089-03-07 is a Monday (1 March 2089 is a Tuesday). Weekday 0 is Monday. Invented data only.
 */
const D = { id: "sD", code: "D12", startMinute: 7 * 60, endMinute: 19 * 60, active: true } satisfies CoverageShift;
const N = { id: "sN", code: "N12", startMinute: 19 * 60, endMinute: 7 * 60, active: true } satisfies CoverageShift;
const OLD = { id: "sOld", code: "OLD", startMinute: 8 * 60, endMinute: 16 * 60, active: false } satisfies CoverageShift;
const SHIFTS = [D, N, OLD];

const MON = "2089-03-07";
const dayOf = (offset: number) => new Date(Date.UTC(2089, 2, 7 + offset)).toISOString().slice(0, 10);
const need = (shiftDefinitionId: string, count: number, weekdays = [0, 1, 2, 3, 4, 5, 6]): RequirementCell[] => weekdays.map((weekday) => ({ shiftDefinitionId, weekday, requiredCount: count }));
const on = (employeeId: string, date: string, shiftDefinitionId: string | null = "sD"): CoverageEntry => ({ employeeId, date, shiftDefinitionId });
const run = (requirements: RequirementCell[], entries: CoverageEntry[], more: Partial<Parameters<typeof checkCoverage>[0]> = {}) =>
  checkCoverage({ from: MON, to: dayOf(6), requirements, shifts: SHIFTS, entries, ...more });

describe("coverage warnings", () => {
  it("says nothing when the site has no requirements set", () => {
    expect(run([], [on("a", MON)])).toEqual([]);
  });

  it("warns for each day and shift that has fewer people than required, and says by how many", () => {
    const ws = run(need("sD", 2), [on("a", MON), on("b", MON), on("a", dayOf(1))]);
    const byDate = Object.fromEntries(ws.map((w) => [w.date, w]));
    expect(byDate[MON]).toBeUndefined(); // two of two
    expect(byDate[dayOf(1)]).toMatchObject({ kind: "COVERAGE", shiftCode: "D12", required: 2, planned: 1 });
    expect(byDate[dayOf(1)].message).toMatch(/short by 1/i);
    expect(byDate[dayOf(2)]).toMatchObject({ required: 2, planned: 0 });
    expect(byDate[dayOf(2)].message).toMatch(/short by 2/i);
    expect(ws).toHaveLength(6); // Tuesday to Sunday
  });

  it("counts a person once per shift per day, even if they are on two rosters of the site", () => {
    const ws = run(need("sD", 2, [0]), [on("a", MON), on("a", MON)]);
    expect(ws).toHaveLength(1);
    expect(ws[0].planned).toBe(1);
  });

  it("counts only people on that shift: another shift or a day off does not cover it", () => {
    const ws = run(need("sD", 2, [0]), [on("a", MON), on("b", MON, "sN"), on("c", MON, null)]);
    expect(ws[0].planned).toBe(1);
  });

  it("only looks at the weekdays that have a requirement", () => {
    const ws = run(need("sD", 1, [5]), []);
    expect(ws.map((w) => w.date)).toEqual([dayOf(5)]); // the Saturday only
  });

  it("looks at each shift separately, and sorts by date and then shift code", () => {
    const ws = run([...need("sD", 1, [0, 1]), ...need("sN", 1, [0])], []);
    expect(ws.map((w) => `${w.date} ${w.shiftCode}`)).toEqual([`${MON} D12`, `${MON} N12`, `${dayOf(1)} D12`]);
  });

  it("ignores a requirement on a retired shift", () => {
    expect(run(need("sOld", 3), [])).toEqual([]);
  });

  it("ignores days outside the site's own start and end dates", () => {
    const ws = run(need("sD", 1), [], { siteStart: dayOf(2), siteEnd: dayOf(4) });
    expect(ws.map((w) => w.date)).toEqual([dayOf(2), dayOf(3), dayOf(4)]);
    expect(run(need("sD", 1), [], { siteStart: null, siteEnd: null })).toHaveLength(7);
  });

  it("only looks at the days of the roster", () => {
    const ws = checkCoverage({ from: dayOf(2), to: dayOf(3), requirements: need("sD", 1), shifts: SHIFTS, entries: [] });
    expect(ws.map((w) => w.date)).toEqual([dayOf(2), dayOf(3)]);
  });

  it("is fine with more people than required", () => {
    expect(run(need("sD", 1, [0]), [on("a", MON), on("b", MON)])).toEqual([]);
  });
});

describe("hours of the week with nobody required", () => {
  it("is null when no requirement is set, or only retired shifts have one", () => {
    expect(uncoveredWindows([], SHIFTS)).toBeNull();
    expect(uncoveredWindows(need("sOld", 1), SHIFTS)).toBeNull();
  });

  it("is empty when day and night shifts are required every day", () => {
    expect(uncoveredWindows([...need("sD", 2), ...need("sN", 2)], SHIFTS)).toEqual([]);
  });

  it("finds the night gap after a day shift required every day", () => {
    const w = uncoveredWindows(need("sD", 1), SHIFTS)!;
    expect(w).toHaveLength(7);
    expect(w[0]).toEqual({ start: 19 * 60, minutes: 12 * 60 });
    expect(describeWindow(w[0])).toBe("Mon 19:00 to Tue 07:00");
  });

  it("joins a weekend into one gap", () => {
    const w = uncoveredWindows(need("sD", 1, [0, 1, 2, 3, 4]), SHIFTS)!;
    expect(w).toHaveLength(5);
    expect(describeWindow(w[4])).toBe("Fri 19:00 to Mon 07:00");
  });

  it("joins the end of the week to the start of the next into one gap", () => {
    const w = uncoveredWindows(need("sD", 1, [5]), SHIFTS)!;
    expect(w).toHaveLength(1);
    expect(w[0]).toEqual({ start: 5 * 1440 + 19 * 60, minutes: 7 * 1440 - 12 * 60 });
    expect(describeWindow(w[0])).toBe("Sat 19:00 to Sat 07:00");
  });

  it("lets a Sunday night shift run into Monday morning", () => {
    const w = uncoveredWindows(need("sN", 1, [6]), SHIFTS)!;
    expect(w).toHaveLength(1);
    expect(describeWindow(w[0])).toBe("Mon 07:00 to Sun 19:00");
  });
});

describe("checking what is entered for a site", () => {
  it("accepts a sensible set, including none at all", () => {
    expect(validateRequirementCells([])).toBeNull();
    expect(validateRequirementCells([...need("sD", 2), ...need("sN", MAX_REQUIRED_COUNT)])).toBeNull();
  });
  it("refuses a day that is not Monday to Sunday", () => {
    expect(validateRequirementCells([{ shiftDefinitionId: "sD", weekday: 7, requiredCount: 1 }])).toMatch(/day/i);
    expect(validateRequirementCells([{ shiftDefinitionId: "sD", weekday: -1, requiredCount: 1 }])).toMatch(/day/i);
    expect(validateRequirementCells([{ shiftDefinitionId: "sD", weekday: 1.5, requiredCount: 1 }])).toMatch(/day/i);
  });
  it("refuses a count that is not a whole number from 1 up", () => {
    for (const bad of [0, -1, 1.5, MAX_REQUIRED_COUNT + 1, Number.NaN]) expect(validateRequirementCells([{ shiftDefinitionId: "sD", weekday: 0, requiredCount: bad }]), String(bad)).toMatch(/whole number/i);
  });
  it("refuses the same shift and day twice", () => {
    expect(validateRequirementCells([...need("sD", 1, [0]), ...need("sD", 2, [0])])).toMatch(/twice|once/i);
  });
});
