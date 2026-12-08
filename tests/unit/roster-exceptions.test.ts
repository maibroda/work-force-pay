import { describe, expect, it } from "vitest";
import { buildRequest, cellKey, planException, validateExceptionShape, type PlanCell, type PlanShift } from "@/lib/roster-exceptions";

/**
 * Roster exceptions (D3 follow-on): swaps, cover and 24-hour doubles, worked out on the roster PLAN only. Pure functions: they change nothing and pay nobody.
 * 2089-03-07 is a Monday. Invented data only.
 */
const D12: PlanShift = { id: "d12", code: "D12", active: true, startMinute: 7 * 60, endMinute: 19 * 60 }; // 07:00 to 19:00
const N12: PlanShift = { id: "n12", code: "N12", active: true, startMinute: 19 * 60, endMinute: 7 * 60 }; // 19:00 to 07:00 next day
const E8: PlanShift = { id: "e8", code: "E8", active: true, startMinute: 6 * 60, endMinute: 14 * 60 }; // 06:00 to 14:00 (overlaps D12)
const L13: PlanShift = { id: "l13", code: "L13", active: true, startMinute: 19 * 60, endMinute: 8 * 60 }; // 13 hours
const OLD: PlanShift = { id: "old", code: "OLD1", active: false, startMinute: 7 * 60, endMinute: 19 * 60 };
const shifts = new Map([D12, N12, E8, L13, OLD].map((s) => [s.id, s]));
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`;

const plan = (entries: Array<[string, string, PlanCell]>) => new Map(entries.map(([e, date, c]) => [cellKey(e, date), c]));
const one = (id: string | null, extra: string | null = null): PlanCell => ({ shiftDefinitionId: id, extraShiftDefinitionId: extra });
const names = new Map([["a", "0001"], ["b", "0002"], ["c", "0003"]]);

describe("a swap", () => {
  it("on the same day gives each person the other's shift", () => {
    const cells = plan([["a", M(7), one("d12")], ["b", M(7), one("n12")]]);
    const req = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(7), extraShiftDefinitionId: null }, cells);
    expect(req).toMatchObject({ ok: true, request: { shiftDefinitionId: "d12", otherShiftDefinitionId: "n12" } });
    if (!req.ok) throw new Error();
    const out = planException(req.request, cells, shifts, names);
    expect(out).toEqual({ ok: true, changes: [{ employeeId: "a", date: M(7), shiftDefinitionId: "n12", extraShiftDefinitionId: null }, { employeeId: "b", date: M(7), shiftDefinitionId: "d12", extraShiftDefinitionId: null }] });
  });

  it("on two different days moves each shift to the other person and leaves the old days off", () => {
    const cells = plan([["a", M(7), one("d12")], ["b", M(8), one("n12")]]);
    const req = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(8), extraShiftDefinitionId: null }, cells);
    if (!req.ok) throw new Error(req.reason);
    const out = planException(req.request, cells, shifts, names);
    expect(out.ok && out.changes).toEqual([
      { employeeId: "a", date: M(7), shiftDefinitionId: null, extraShiftDefinitionId: null },
      { employeeId: "a", date: M(8), shiftDefinitionId: "n12", extraShiftDefinitionId: null },
      { employeeId: "b", date: M(8), shiftDefinitionId: null, extraShiftDefinitionId: null },
      { employeeId: "b", date: M(7), shiftDefinitionId: "d12", extraShiftDefinitionId: null },
    ]);
  });

  it("is refused when it would change nothing, or when someone is already on a shift on the day they would take", () => {
    const same = plan([["a", M(7), one("d12")], ["b", M(7), one("d12")]]);
    const r1 = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(7), extraShiftDefinitionId: null }, same);
    expect(r1.ok && planException(r1.request, same, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/same shift/i) });
    const busy = plan([["a", M(7), one("d12")], ["b", M(8), one("n12")], ["a", M(8), one("e8")]]);
    const r2 = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(8), extraShiftDefinitionId: null }, busy);
    expect(r2.ok && planException(r2.request, busy, shifts, names)).toMatchObject({ ok: false, reason: expect.stringContaining("0001") });
    const dayOff = plan([["a", M(7), one("d12")], ["b", M(8), one("n12")], ["a", M(8), one(null)], ["b", M(7), one(null)]]);
    const r3 = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(8), extraShiftDefinitionId: null }, dayOff);
    expect(r3.ok && planException(r3.request, dayOff, shifts, names).ok).toBe(true); // a day off set on purpose can be taken
  });

  it("needs both people to be on a shift, and cannot swap a double", () => {
    const none = plan([["a", M(7), one("d12")]]);
    expect(buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(7), extraShiftDefinitionId: null }, none)).toMatchObject({ ok: false });
    const dbl = plan([["a", M(7), one("d12", "n12")], ["b", M(7), one("e8")]]);
    const r = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(7), extraShiftDefinitionId: null }, dbl);
    expect(r.ok && planException(r.request, dbl, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/double/i) });
  });

  it("is refused when the plan has changed since it was asked for, or a shift has been retired", () => {
    const cells = plan([["a", M(7), one("d12")], ["b", M(7), one("n12")]]);
    const req = buildRequest({ kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(7), extraShiftDefinitionId: null }, cells);
    if (!req.ok) throw new Error();
    const changed = plan([["a", M(7), one("e8")], ["b", M(7), one("n12")]]);
    expect(planException(req.request, changed, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/changed/i) });
    const retired = new Map(shifts).set("n12", { ...N12, active: false });
    expect(planException(req.request, cells, retired, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/retired/i) });
  });
});

describe("cover", () => {
  const ask = { kind: "COVER" as const, employeeId: "a", date: M(7), otherEmployeeId: "c", otherDate: null, extraShiftDefinitionId: null };

  it("puts the covering person on the shift and leaves the original person on a day off", () => {
    const cells = plan([["a", M(7), one("d12")]]);
    const req = buildRequest(ask, cells);
    if (!req.ok) throw new Error(req.reason);
    expect(req.request).toMatchObject({ shiftDefinitionId: "d12", otherShiftDefinitionId: null });
    expect(planException(req.request, cells, shifts, names)).toEqual({ ok: true, changes: [{ employeeId: "a", date: M(7), shiftDefinitionId: null, extraShiftDefinitionId: null }, { employeeId: "c", date: M(7), shiftDefinitionId: "d12", extraShiftDefinitionId: null }] });
  });

  it("can use a day off the covering person was given on purpose, but not a day they already work", () => {
    const off = plan([["a", M(7), one("d12")], ["c", M(7), one(null)]]);
    const r1 = buildRequest(ask, off);
    expect(r1.ok && planException(r1.request, off, shifts, names).ok).toBe(true);
    const busy = plan([["a", M(7), one("d12")], ["c", M(7), one("n12")]]);
    const r2 = buildRequest(ask, busy);
    expect(r2.ok && planException(r2.request, busy, shifts, names)).toMatchObject({ ok: false, reason: expect.stringContaining("0003") });
  });

  it("needs the original person to be on a shift, and not on a double", () => {
    expect(buildRequest(ask, plan([["a", M(7), one(null)]]))).toMatchObject({ ok: false });
    expect(buildRequest(ask, plan([]))).toMatchObject({ ok: false });
    const dbl = plan([["a", M(7), one("d12", "n12")]]);
    const r = buildRequest(ask, dbl);
    expect(r.ok && planException(r.request, dbl, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/double/i) });
  });

  it("is refused when the original person's shift has changed since, or the shift is retired", () => {
    const cells = plan([["a", M(7), one("d12")]]);
    const req = buildRequest(ask, cells);
    if (!req.ok) throw new Error();
    expect(planException(req.request, plan([["a", M(7), one("n12")]]), shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/changed/i) });
    expect(planException(req.request, cells, new Map(shifts).set("d12", { ...D12, active: false }), names)).toMatchObject({ ok: false, reason: expect.stringMatching(/retired/i) });
  });
});

describe("a 24-hour double", () => {
  const ask = (extra: string | null) => ({ kind: "DOUBLE" as const, employeeId: "a", date: M(7), otherEmployeeId: null, otherDate: null, extraShiftDefinitionId: extra });

  it("adds a second shift on the same day when the two together are 24 hours or less and do not overlap", () => {
    const cells = plan([["a", M(7), one("d12")]]);
    const req = buildRequest(ask("n12"), cells);
    if (!req.ok) throw new Error(req.reason);
    expect(planException(req.request, cells, shifts, names)).toEqual({ ok: true, changes: [{ employeeId: "a", date: M(7), shiftDefinitionId: "d12", extraShiftDefinitionId: "n12" }] });
    const nd = plan([["a", M(7), one("n12")]]);
    const r2 = buildRequest(ask("d12"), nd); // either order
    expect(r2.ok && planException(r2.request, nd, shifts, names).ok).toBe(true);
  });

  it("is refused when the shifts overlap, are the same, or together run past 24 hours", () => {
    const cells = plan([["a", M(7), one("d12")]]);
    const overlap = buildRequest(ask("e8"), cells);
    expect(overlap.ok && planException(overlap.request, cells, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/overlap/i) });
    const same = buildRequest(ask("d12"), cells);
    expect(same.ok && planException(same.request, cells, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/different shift/i) });
    const long = buildRequest(ask("l13"), cells); // 12 + 13 hours
    expect(long.ok && planException(long.request, cells, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/24 hours/i) });
  });

  it("needs a first shift, an active second shift, and is not allowed on a double already", () => {
    expect(buildRequest(ask("n12"), plan([["a", M(7), one(null)]]))).toMatchObject({ ok: false });
    expect(buildRequest(ask("n12"), plan([]))).toMatchObject({ ok: false });
    const cells = plan([["a", M(7), one("d12")]]);
    const retired = buildRequest(ask("old"), cells);
    expect(retired.ok && planException(retired.request, cells, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/retired/i) });
    const already = plan([["a", M(7), one("d12", "n12")]]);
    const r = buildRequest(ask("e8"), already);
    expect(r.ok && planException(r.request, already, shifts, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/already/i) });
  });
});

describe("what a request must say", () => {
  const ok = { kind: "SWAP", employeeId: "a", date: M(7), otherEmployeeId: "b", otherDate: M(8), extraShiftDefinitionId: null, reason: "Family event" };
  it("accepts a complete request of each kind", () => {
    expect(validateExceptionShape(ok)).toBeNull();
    expect(validateExceptionShape({ ...ok, kind: "COVER", otherDate: null })).toBeNull();
    expect(validateExceptionShape({ ...ok, kind: "DOUBLE", otherEmployeeId: null, otherDate: null, extraShiftDefinitionId: "n12" })).toBeNull();
  });
  it("refuses a missing reason, a long reason, an unknown kind and a bad date", () => {
    expect(validateExceptionShape({ ...ok, reason: "   " })).toMatch(/reason/i);
    expect(validateExceptionShape({ ...ok, reason: "x".repeat(501) })).toMatch(/reason/i);
    expect(validateExceptionShape({ ...ok, kind: "TRADE" })).toMatch(/swap, cover or double/i);
    expect(validateExceptionShape({ ...ok, date: "07/03/2089" })).toMatch(/date/i);
    expect(validateExceptionShape({ ...ok, otherDate: "2089-02-30" })).toMatch(/date/i);
  });
  it("refuses what each kind needs but does not have, and the same person twice", () => {
    expect(validateExceptionShape({ ...ok, otherEmployeeId: null })).toMatch(/other person/i);
    expect(validateExceptionShape({ ...ok, otherDate: null })).toMatch(/other person.*date|date.*other person/i);
    expect(validateExceptionShape({ ...ok, kind: "COVER", otherEmployeeId: null, otherDate: null })).toMatch(/covering person/i);
    expect(validateExceptionShape({ ...ok, kind: "DOUBLE", otherEmployeeId: null, otherDate: null, extraShiftDefinitionId: null })).toMatch(/second shift/i);
    expect(validateExceptionShape({ ...ok, otherEmployeeId: "a" })).toMatch(/two different people/i);
    expect(validateExceptionShape({ ...ok, kind: "COVER", otherEmployeeId: "a", otherDate: null })).toMatch(/two different people/i);
  });
});
