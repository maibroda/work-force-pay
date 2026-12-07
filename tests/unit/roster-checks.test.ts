import { describe, expect, it } from "vitest";
import { checkClientRule, checkRosterEntries, DEFAULT_MIN_REST_HOURS, DEFAULT_WEEKLY_HOURS_CAP, type CheckEntry, type ClientRule } from "@/lib/roster-checks";

/**
 * D3 slice 3a: warnings on rosters (weekly hours, minimum rest, approved leave). They only ever warn: nothing here blocks or pays anything.
 * Dates used: 2089-03-07 is a Monday (1 March 2089 is a Tuesday). Invented data only.
 */
const D12 = { code: "D12", startMinute: 7 * 60, endMinute: 19 * 60, unpaidBreakMinutes: 60 }; // 12 hours long, 11 paid
const N12 = { code: "N12", startMinute: 19 * 60, endMinute: 7 * 60, unpaidBreakMinutes: 0 }; // 12 hours long, 12 paid, ends the next morning
const EARLY = { code: "E7", startMinute: 3 * 60, endMinute: 10 * 60, unpaidBreakMinutes: 0 };
const EARLY_1 = { code: "E7B", startMinute: 3 * 60 - 1, endMinute: 10 * 60, unpaidBreakMinutes: 0 }; // one minute earlier

const MON = "2089-03-07";
const dayOf = (offset: number, base = MON) => {
  const t = Date.UTC(+base.slice(0, 4), +base.slice(5, 7) - 1, +base.slice(8, 10) + offset);
  return new Date(t).toISOString().slice(0, 10);
};
const entry = (employeeId: string, date: string, shift: CheckEntry["shift"], clientId = "c1", rosterId = "r1"): CheckEntry => ({ employeeId, date, shift, clientId, rosterId });
const NO_RULES = new Map<string, ClientRule>();
const run = (entries: CheckEntry[], rules: Map<string, ClientRule> = NO_RULES, leaves: Array<{ employeeId: string; startDate: string; endDate: string }> = []) => checkRosterEntries({ entries, rules, leaves });
const only = (kind: string, ws: ReturnType<typeof run>) => ws.filter((w) => w.kind === kind);

describe("the defaults", () => {
  it("are 60 hours a week and 8 hours of rest, until a client has its own", () => {
    expect(DEFAULT_WEEKLY_HOURS_CAP).toBe(60);
    expect(DEFAULT_MIN_REST_HOURS).toBe(8);
  });
});

describe("weekly hours", () => {
  it("does not warn at or under the limit, and counts paid hours (length minus the unpaid break)", () => {
    const five = [0, 1, 2, 3, 4].map((i) => entry("p1", dayOf(i), D12)); // 5 x 11 = 55
    expect(only("WEEKLY_HOURS", run(five))).toEqual([]);
    const sixNights = [0, 1, 2, 3, 4].map((i) => entry("p1", dayOf(i), N12)); // 5 x 12 = 60 exactly: allowed
    expect(only("WEEKLY_HOURS", run(sixNights))).toEqual([]);
    // 6 days of 11 paid hours is 66; the full length would be 72, so a limit of 70 shows that paid hours are what count
    const six = [0, 1, 2, 3, 4, 5].map((i) => entry("p1", dayOf(i), D12));
    expect(only("WEEKLY_HOURS", run(six, new Map([["c1", { weeklyHoursCap: 70, minRestHours: null }]])))).toEqual([]);
  });

  it("warns above the limit, once per person and week, naming the Monday, the total and the limit", () => {
    const six = [0, 1, 2, 3, 4, 5].map((i) => entry("p1", dayOf(i), D12)); // 66 hours
    const w = only("WEEKLY_HOURS", run(six));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ kind: "WEEKLY_HOURS", employeeId: "p1", date: MON });
    expect(w[0].message).toMatch(/66h/);
    expect(w[0].message).toMatch(/60h/);
  });

  it("counts a Monday-to-Sunday week, so hours either side of a Sunday are not added together", () => {
    // Thursday to Sunday (44 hours) and the next Monday to Thursday (44 hours): 88 over eight days, but under 60 in each week
    const split = [3, 4, 5, 6, 7, 8, 9, 10].map((i) => entry("p1", dayOf(i - 0), D12));
    expect(only("WEEKLY_HOURS", run(split))).toEqual([]);
  });

  it("uses the client's own limit, and the default when it has none", () => {
    const five = [0, 1, 2, 3, 4].map((i) => entry("p1", dayOf(i), D12)); // 55
    expect(only("WEEKLY_HOURS", run(five, new Map([["c1", { weeklyHoursCap: 40, minRestHours: null }]])))).toHaveLength(1);
    expect(only("WEEKLY_HOURS", run(five, new Map([["c1", { weeklyHoursCap: null, minRestHours: null }]])))).toEqual([]);
    expect(only("WEEKLY_HOURS", run(five, new Map([["other", { weeklyHoursCap: 40, minRestHours: null }]])))).toEqual([]);
  });

  it("adds a person's entries from every roster and every client in the week, and applies the lowest limit among their clients", () => {
    const entries = [
      entry("p1", dayOf(0), D12, "cA", "rA"),
      entry("p1", dayOf(1), D12, "cA", "rA"),
      entry("p1", dayOf(2), D12, "cB", "rB"),
      entry("p1", dayOf(3), D12, "cB", "rB"), // 44 hours in all
    ];
    expect(only("WEEKLY_HOURS", run(entries))).toEqual([]); // the default 60
    const rules = new Map<string, ClientRule>([["cB", { weeklyHoursCap: 40, minRestHours: null }]]);
    const w = only("WEEKLY_HOURS", run(entries, rules));
    expect(w).toHaveLength(1); // cB's 40 applies to the whole week
    expect(w[0].rosterIds.sort()).toEqual(["rA", "rB"]);
    expect(w[0].message).toMatch(/44h/);
    expect(w[0].message).toMatch(/40h/);
  });

  it("ignores days off set on purpose, and keeps people apart", () => {
    const withOff = [...[0, 1, 2, 3, 4].map((i) => entry("p1", dayOf(i), D12)), entry("p1", dayOf(5), null), entry("p1", dayOf(6), null)];
    expect(only("WEEKLY_HOURS", run(withOff))).toEqual([]);
    const two = [...[0, 1, 2, 3].map((i) => entry("p1", dayOf(i), D12)), ...[0, 1, 2, 3].map((i) => entry("p2", dayOf(i), D12))]; // 44 each, 88 together
    expect(only("WEEKLY_HOURS", run(two))).toEqual([]);
  });
});

describe("minimum rest", () => {
  const rest = (entries: CheckEntry[], rules: Map<string, ClientRule> = NO_RULES) => only("MIN_REST", run(entries, rules));

  it("does not warn when there are 8 hours or more between the end of one shift and the start of the next", () => {
    expect(rest([entry("p1", dayOf(0), D12), entry("p1", dayOf(1), D12)])).toEqual([]); // ends 19:00, next starts 07:00: 12 hours
    expect(rest([entry("p1", dayOf(0), D12), entry("p1", dayOf(1), EARLY)])).toEqual([]); // ends 19:00, next starts 03:00: exactly 8 hours
  });

  it("warns below the minimum, on the date of the later shift, naming how much rest there was", () => {
    const w = rest([entry("p1", dayOf(0), D12, "c1", "rA"), entry("p1", dayOf(1), EARLY_1, "c1", "rB")]); // 7h59 of rest
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ kind: "MIN_REST", employeeId: "p1", date: dayOf(1) });
    expect(w[0].message).toMatch(/7h 59m/);
    expect(w[0].message).toMatch(/8h/);
    expect(w[0].rosterIds.sort()).toEqual(["rA", "rB"]);
  });

  it("works across midnight: a night shift ends the next morning", () => {
    const w = rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(1), D12)]); // ends 07:00 Tuesday, next starts 07:00 Tuesday: no rest
    expect(w).toHaveLength(1);
    expect(w[0].date).toBe(dayOf(1));
    expect(w[0].message).toMatch(/^No rest after/); // not "0m of rest"
    expect(rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(2), D12)])).toEqual([]); // a full day between them
  });

  it("works across a month end and a year end", () => {
    expect(rest([entry("p1", "2089-12-31", N12), entry("p1", "2090-01-01", D12)])).toHaveLength(1);
    expect(rest([entry("p1", "2089-02-28", N12), entry("p1", "2089-03-01", D12)])).toHaveLength(1);
  });

  it("says so plainly when two shifts overlap, as when a person is in two rosters on the same day", () => {
    const w = rest([entry("p1", dayOf(0), D12, "c1", "rA"), entry("p1", dayOf(0), D12, "c2", "rB")]);
    expect(w).toHaveLength(1);
    expect(w[0].message).toMatch(/overlap/i);
  });

  it("uses the client's own minimum, and the stricter minimum when two clients are side by side", () => {
    const a = [entry("p1", dayOf(0), D12, "cA"), entry("p1", dayOf(1), D12, "cA")]; // 12 hours of rest
    expect(rest(a, new Map([["cA", { weeklyHoursCap: null, minRestHours: 12 }]]))).toEqual([]);
    expect(rest(a, new Map([["cA", { weeklyHoursCap: null, minRestHours: 13 }]]))).toHaveLength(1);
    const mixed = [entry("p1", dayOf(0), D12, "cA"), entry("p1", dayOf(1), EARLY_1, "cB")]; // a gap of 7h59
    expect(rest(mixed, new Map([["cA", { weeklyHoursCap: null, minRestHours: 4 }], ["cB", { weeklyHoursCap: null, minRestHours: 8 }]]))).toHaveLength(1); // cB's 8 is the stricter
    expect(rest(mixed, new Map([["cA", { weeklyHoursCap: null, minRestHours: 4 }], ["cB", { weeklyHoursCap: null, minRestHours: 4 }]]))).toEqual([]);
  });

  it("a minimum of 0 means no check, days off are not shifts, and people are kept apart", () => {
    expect(rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(1), D12)], new Map([["c1", { weeklyHoursCap: null, minRestHours: 0 }]]))).toEqual([]);
    expect(rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(1), null)])).toEqual([]);
    expect(rest([entry("p1", dayOf(0), N12), entry("p2", dayOf(1), D12)])).toEqual([]);
  });

  it("checks each neighbouring pair, so a run of short gaps gives one warning per gap", () => {
    expect(rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(1), N12), entry("p1", dayOf(2), N12)])).toHaveLength(0); // 12 hours between each
    expect(rest([entry("p1", dayOf(0), N12), entry("p1", dayOf(1), D12), entry("p1", dayOf(2), D12)])).toHaveLength(1); // only the first gap is short
  });
});

describe("approved leave", () => {
  const leave = [{ employeeId: "p1", startDate: dayOf(0), endDate: dayOf(2) }];
  it("warns for a shift on a day of approved leave, and not for other days, days off or other people", () => {
    const w = only("LEAVE", run([entry("p1", dayOf(1), D12), entry("p1", dayOf(3), D12), entry("p2", dayOf(1), D12), entry("p1", dayOf(2), null)], NO_RULES, leave));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ kind: "LEAVE", employeeId: "p1", date: dayOf(1) });
    expect(w[0].message).toMatch(/leave/i);
  });
  it("includes the first and last day of the leave", () => {
    expect(only("LEAVE", run([entry("p1", dayOf(0), D12), entry("p1", dayOf(2), D12)], NO_RULES, leave))).toHaveLength(2);
  });
});

describe("the result", () => {
  it("is empty when nothing is wrong, and in date order when several things are", () => {
    expect(run([])).toEqual([]);
    const entries = [...[0, 1, 2, 3, 4, 5].map((i) => entry("p1", dayOf(i), D12)), entry("p1", dayOf(7), N12), entry("p1", dayOf(8), D12)];
    const ws = run(entries, NO_RULES, [{ employeeId: "p1", startDate: dayOf(2), endDate: dayOf(2) }]);
    expect(ws.map((w) => w.kind).sort()).toEqual(["LEAVE", "MIN_REST", "WEEKLY_HOURS"]);
    const dates = ws.map((w) => w.date);
    expect([...dates].sort()).toEqual(dates);
  });
});

describe("a client's settings", () => {
  it("accepts whole numbers in range, or blank for the default", () => {
    expect(checkClientRule({ weeklyHoursCap: 60, minRestHours: 8 })).toBeNull();
    expect(checkClientRule({ weeklyHoursCap: null, minRestHours: null })).toBeNull();
    expect(checkClientRule({ weeklyHoursCap: 168, minRestHours: 0 })).toBeNull();
    expect(checkClientRule({ weeklyHoursCap: 1, minRestHours: 24 })).toBeNull();
  });
  it("refuses what cannot be right, saying which one", () => {
    expect(checkClientRule({ weeklyHoursCap: 0, minRestHours: null })).toMatch(/hours/i);
    expect(checkClientRule({ weeklyHoursCap: 169, minRestHours: null })).toMatch(/168/);
    expect(checkClientRule({ weeklyHoursCap: 40.5, minRestHours: null })).toMatch(/whole/i);
    expect(checkClientRule({ weeklyHoursCap: null, minRestHours: -1 })).toMatch(/rest/i);
    expect(checkClientRule({ weeklyHoursCap: null, minRestHours: 25 })).toMatch(/24/);
    expect(checkClientRule({ weeklyHoursCap: Number.NaN, minRestHours: null })).toMatch(/hours/i);
  });
});
