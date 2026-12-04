import { describe, expect, it } from "vitest";
import { checkShift, crossesMidnight, formatClock, formatDuration, normaliseShiftCode, paidMinutes, parseClock, shiftMinutes } from "@/lib/shifts";

/** D3 slice 1: shift definitions. Pure rules, no database. Invented times only. */
describe("clock times", () => {
  it("reads HH:MM as minutes from midnight and refuses anything else", () => {
    expect(parseClock("00:00")).toBe(0);
    expect(parseClock("07:00")).toBe(420);
    expect(parseClock("19:30")).toBe(1170);
    expect(parseClock("23:59")).toBe(1439);
    for (const bad of ["24:00", "7:5", "19:60", "", "noon", "07:00:00", "-1:00"]) expect(parseClock(bad), bad).toBeNull();
  });
  it("writes minutes back as HH:MM", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(420)).toBe("07:00");
    expect(formatClock(1170)).toBe("19:30");
  });
});

describe("length, midnight and paid minutes", () => {
  it("a day shift does not cross midnight; a night shift does", () => {
    expect(crossesMidnight(420, 1140)).toBe(false); // 07:00 to 19:00
    expect(crossesMidnight(1140, 420)).toBe(true); // 19:00 to 07:00
  });
  it("measures the length of day, night and 24-hour shifts", () => {
    expect(shiftMinutes(420, 1140)).toBe(720);
    expect(shiftMinutes(1140, 420)).toBe(720);
    expect(shiftMinutes(420, 420)).toBe(1440); // the same time again means a full 24 hours (the double)
    expect(crossesMidnight(420, 420)).toBe(true);
  });
  it("paid minutes are the length minus the unpaid break", () => {
    expect(paidMinutes(420, 1140, 60)).toBe(660);
    expect(paidMinutes(1140, 420, 0)).toBe(720);
  });
  it("shows a length in plain words", () => {
    expect(formatDuration(720)).toBe("12h");
    expect(formatDuration(690)).toBe("11h 30m");
    expect(formatDuration(45)).toBe("45m");
  });
});

describe("the shift code", () => {
  it("is trimmed and upper-cased, and only letters, numbers, dash and underscore are allowed", () => {
    expect(normaliseShiftCode("  d12 ")).toBe("D12");
    expect(normaliseShiftCode("N-12_a")).toBe("N-12_A");
    for (const bad of ["", "   ", "D 12", "D/12", "ABCDEFGHIJKLM"]) expect(normaliseShiftCode(bad), bad).toBeNull();
  });
});

describe("checking a whole shift", () => {
  const ok = { code: "d12", name: " 12-hour Day ", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };
  it("accepts a valid shift and returns it cleaned", () => {
    const r = checkShift(ok);
    expect(r).toEqual({ ok: true, value: { code: "D12", name: "12-hour Day", startMinute: 420, endMinute: 1140, unpaidBreakMinutes: 60, isNight: false } });
  });
  it("accepts a night shift across midnight and a 24-hour double", () => {
    expect(checkShift({ ...ok, code: "n12", start: "19:00", end: "07:00", isNight: true }).ok).toBe(true);
    expect(checkShift({ ...ok, code: "x24", start: "07:00", end: "07:00", unpaidBreakMinutes: 120 }).ok).toBe(true);
  });
  it("refuses, in plain words, what cannot be right", () => {
    const msg = (o: object) => {
      const r = checkShift({ ...ok, ...o });
      return r.ok ? "OK" : r.message;
    };
    expect(msg({ code: "" })).toMatch(/code/i);
    expect(msg({ name: "  " })).toMatch(/name/i);
    expect(msg({ start: "7am" })).toMatch(/start/i);
    expect(msg({ end: "25:00" })).toMatch(/end/i);
    expect(msg({ unpaidBreakMinutes: -5 })).toMatch(/break/i);
    expect(msg({ unpaidBreakMinutes: 720 })).toMatch(/shorter/i); // a break as long as the shift leaves nothing to pay
    expect(msg({ unpaidBreakMinutes: 1.5 })).toMatch(/whole/i);
  });
});
