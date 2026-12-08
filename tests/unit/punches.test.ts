import { describe, expect, it } from "vitest";
import { parseWatLocal } from "@/lib/payroll/time-entry";
import { checkPunchTime, clockSkewed, effectiveOnly, lateEarly, punchDate, scheduleWindow, summariseDay, validatePunchShape } from "@/lib/punches";

/** D4 slice 1: punch times (arrived / left) as the instants they are, the Lagos date a punch belongs to, clock skew, and late / early against the rostered shift. Display only: nothing here is pay. */
const at = (s: string) => parseWatLocal(s);
const D12 = { startMinute: 7 * 60, endMinute: 19 * 60 };
const N12 = { startMinute: 19 * 60, endMinute: 7 * 60 };

describe("clock skew", () => {
  const server = at("2027-03-02T07:00");
  it("flags a device clock more than 5 minutes away from the server, in either direction", () => {
    expect(clockSkewed(at("2027-03-02T07:05"), server)).toBe(false); // exactly 5 minutes is fine
    expect(clockSkewed(at("2027-03-02T07:06"), server)).toBe(true);
    expect(clockSkewed(at("2027-03-02T06:54"), server)).toBe(true);
    expect(clockSkewed(at("2027-03-02T06:55"), server)).toBe(false);
  });
  it("cannot be judged without a device time, so it is not flagged", () => {
    expect(clockSkewed(null, server)).toBe(false);
  });
});

describe("checkPunchTime", () => {
  const server = at("2027-03-02T12:00");
  it("accepts a past time on a whole minute, and a time up to 5 minutes ahead of the server", () => {
    expect(checkPunchTime(at("2027-03-02T07:00"), server)).toBeNull();
    expect(checkPunchTime(at("2027-03-02T12:05"), server)).toBeNull();
  });
  it("refuses a time in the future, a time that is not a whole minute and an invalid date", () => {
    expect(checkPunchTime(at("2027-03-02T12:06"), server)).toMatch(/future/);
    expect(checkPunchTime(new Date(at("2027-03-02T07:00").getTime() + 1000), server)).toMatch(/whole minute/);
    expect(checkPunchTime(new Date("nope"), server)).toMatch(/not a valid/);
  });
});

describe("the Lagos date a punch belongs to", () => {
  it("an arrival belongs to the Lagos date it happened on: 23:30 UTC is already tomorrow in Lagos", () => {
    expect(punchDate("IN", new Date("2027-03-02T23:30:00Z"), null)).toBe("2027-03-03");
    expect(punchDate("IN", at("2027-03-02T07:00"), null)).toBe("2027-03-02");
  });
  it("a leaving time belongs to the date of the arrival it closes, so a night shift stays on its start date", () => {
    const open = { punchedAt: at("2027-03-02T18:50"), localDate: "2027-03-02" };
    expect(punchDate("OUT", at("2027-03-03T07:05"), open)).toBe("2027-03-02");
  });
  it("a leaving time with no arrival, or an arrival more than 24 hours earlier, belongs to its own Lagos date", () => {
    expect(punchDate("OUT", at("2027-03-03T07:05"), null)).toBe("2027-03-03");
    const old = { punchedAt: at("2027-03-01T06:00"), localDate: "2027-03-01" };
    expect(punchDate("OUT", at("2027-03-03T07:05"), old)).toBe("2027-03-03");
  });
});

describe("the scheduled window of a day", () => {
  it("is one shift, with the end after midnight for a night shift", () => {
    expect(scheduleWindow([D12])).toEqual({ startMinute: 420, endMinute: 1140 });
    expect(scheduleWindow([N12])).toEqual({ startMinute: 1140, endMinute: 1860 });
  });
  it("is from the first start to the last end for a 24-hour double", () => {
    expect(scheduleWindow([D12, N12])).toEqual({ startMinute: 420, endMinute: 1860 });
  });
  it("is nothing when nobody is rostered", () => {
    expect(scheduleWindow([])).toBeNull();
  });
});

describe("late and early against the rostered shift", () => {
  const day = scheduleWindow([D12]);
  it("a punch on or before the start is not late; after it is late by the whole minutes", () => {
    expect(lateEarly("2027-03-02", day, at("2027-03-02T06:50"), at("2027-03-02T19:00"))).toEqual({ lateMinutes: 0, earlyMinutes: 0 });
    expect(lateEarly("2027-03-02", day, at("2027-03-02T07:12"), at("2027-03-02T19:00"))).toEqual({ lateMinutes: 12, earlyMinutes: 0 });
  });
  it("leaving before the end is early; staying on after it is not", () => {
    expect(lateEarly("2027-03-02", day, at("2027-03-02T07:00"), at("2027-03-02T18:30"))).toEqual({ lateMinutes: 0, earlyMinutes: 30 });
    expect(lateEarly("2027-03-02", day, at("2027-03-02T07:00"), at("2027-03-02T19:40"))).toEqual({ lateMinutes: 0, earlyMinutes: 0 });
  });
  it("a night shift is measured from its start date and ends the next morning", () => {
    const night = scheduleWindow([N12]);
    expect(lateEarly("2027-03-02", night, at("2027-03-02T19:20"), at("2027-03-03T06:30"))).toEqual({ lateMinutes: 20, earlyMinutes: 30 });
  });
  it("cannot be measured without a rostered shift or without the punch", () => {
    expect(lateEarly("2027-03-02", null, at("2027-03-02T07:12"), at("2027-03-02T19:00"))).toEqual({ lateMinutes: null, earlyMinutes: null });
    expect(lateEarly("2027-03-02", day, null, null)).toEqual({ lateMinutes: null, earlyMinutes: null });
  });
});

describe("corrections keep the original: only the latest of a chain counts", () => {
  it("drops a punch that has been replaced, and keeps the replacement", () => {
    const rows = [
      { id: "a", supersedesId: null },
      { id: "b", supersedesId: "a" },
      { id: "c", supersedesId: null },
      { id: "d", supersedesId: "b" },
    ];
    expect(effectiveOnly(rows).map((r) => r.id)).toEqual(["c", "d"]);
  });
});

describe("one day for one person", () => {
  const day = scheduleWindow([D12]);
  it("takes the first arrival and the last leaving, and reports what is missing", () => {
    const out = summariseDay("2027-03-02", [
      { kind: "IN" as const, punchedAt: at("2027-03-02T07:15"), skewed: false },
      { kind: "IN" as const, punchedAt: at("2027-03-02T07:05"), skewed: false },
      { kind: "OUT" as const, punchedAt: at("2027-03-02T18:00"), skewed: true },
      { kind: "OUT" as const, punchedAt: at("2027-03-02T18:45"), skewed: false },
    ], day);
    expect(out).toMatchObject({ firstIn: at("2027-03-02T07:05"), lastOut: at("2027-03-02T18:45"), lateMinutes: 5, earlyMinutes: 15, missingIn: false, missingOut: false, skewed: true });
    expect(summariseDay("2027-03-02", [{ kind: "IN" as const, punchedAt: at("2027-03-02T07:00"), skewed: false }], day)).toMatchObject({ missingOut: true, missingIn: false, earlyMinutes: null });
    expect(summariseDay("2027-03-02", [], day)).toMatchObject({ missingIn: true, missingOut: true, lateMinutes: null });
  });
});

describe("validatePunchShape", () => {
  const ok = { kind: "IN", employeeId: "e1", beatId: "b1", punchedAt: "2027-03-02T07:00", source: "SUPERVISOR", reason: null as string | null };
  it("accepts a good punch", () => {
    expect(validatePunchShape(ok)).toBeNull();
  });
  it("refuses an unknown kind, a missing person or site, an unknown source and a time that is not Nigerian clock time", () => {
    expect(validatePunchShape({ ...ok, kind: "BREAK" })).toMatch(/arrived or left/);
    expect(validatePunchShape({ ...ok, employeeId: "" })).toMatch(/person/);
    expect(validatePunchShape({ ...ok, beatId: "" })).toMatch(/site/);
    expect(validatePunchShape({ ...ok, source: "PHONE" })).toMatch(/source/);
    expect(validatePunchShape({ ...ok, punchedAt: "2027-03-02 07:00" })).toMatch(/date and time/);
  });
});
