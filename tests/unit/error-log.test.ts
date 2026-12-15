import { describe, expect, it } from "vitest";
import { ALREADY_EXISTS, INPUT_INVALID, PERMISSION_DENIED, UNEXPECTED } from "@/lib/problem";
import { entryFor, fingerprintOf, ERROR_KINDS } from "@/lib/error-log";

/** ERROR LOG (docs/plans/error-log.md). What may be remembered about a failure: never its message, only its kind, code, title, source and a one-way fingerprint. */
describe("the fingerprint groups the same wording and nothing else", () => {
  it("is the same when only numbers, quoted text or case differ", () => {
    const a = fingerprintOf('Employee "Ada Obi" EMP-00123 has 4 days outstanding.');
    expect(fingerprintOf('Employee "Tunde Bello" EMP-00987 has 12 days outstanding.')).toBe(a);
    expect(fingerprintOf("EMPLOYEE 'x' emp-1 HAS 1 DAYS OUTSTANDING.")).toBe(a);
  });
  it("differs for a different wording", () => {
    expect(fingerprintOf("The payroll is locked.")).not.toBe(fingerprintOf("The payroll is approved."));
  });
  it("is short, lower-case hex, and does not contain the message", () => {
    const m = "Account 0123456789 for Ada Obi is not valid.";
    const f = fingerprintOf(m);
    expect(f).toMatch(/^[0-9a-f]{16}$/);
    expect(f).not.toContain("ada");
  });
});

describe("an entry holds no free text", () => {
  const msg = 'Employee "Ada Obi" EMP-00123 account 0123456789 was not found.';
  it("a classified business error keeps its code and the fixed title, never the message", () => {
    const e = entryFor({ message: msg, problem: { code: "NOT_FOUND", title: 'Employee "Ada Obi" EMP-00123 not found' }, source: "employees.ts", permission: "employee.manage" });
    expect(e).toMatchObject({ kind: "BUSINESS", code: "NOT_FOUND", title: "Not found", source: "employees.ts", permission: "employee.manage" });
    expect(JSON.stringify(e)).not.toMatch(/Ada|Obi|EMP-00123|0123456789/);
  });
  it("the problem's own title is never stored: it can be built from the message", () => {
    const e = entryFor({ message: "m", problem: { code: "NOT_FOUND", title: 'Employee "Ada Obi" not found' } });
    expect(e.title).toBe("Not found");
  });
  it("a code that is not a plain upper-case identifier is stored as UNCLASSIFIED", () => {
    for (const code of ["Ada Obi not found", "not_found", "X", "CODE WITH SPACE", 'E"1', ""]) expect(entryFor({ message: "m", problem: { code, title: "t" } }).code).toBe("UNCLASSIFIED");
  });
  it("a message nobody has classified is UNCLASSIFIED with a generic title, still without the message", () => {
    const e = entryFor({ message: msg, problem: null });
    expect(e).toMatchObject({ kind: "BUSINESS", code: "UNCLASSIFIED", title: "An unclassified business rule refused this" });
    expect(JSON.stringify(e)).not.toMatch(/Ada|Obi|0123456789/);
  });
  it("the fixed problems have their own kinds", () => {
    expect(entryFor({ message: "x", problem: INPUT_INVALID }).kind).toBe("INPUT");
    expect(entryFor({ message: "x", problem: ALREADY_EXISTS }).kind).toBe("DUPLICATE");
    expect(entryFor({ message: "x", problem: PERMISSION_DENIED }).kind).toBe("PERMISSION");
  });
  it("an unexpected fault keeps the error's class name and, for a database error, its code; never its message", () => {
    const err = Object.assign(new Error('Unique constraint failed on the fields: (`accountNumber`) value 0123456789'), { name: "PrismaClientKnownRequestError", code: "P2002" });
    const e = entryFor({ message: err.message, problem: UNEXPECTED, error: err });
    expect(e).toMatchObject({ kind: "UNEXPECTED", code: "UNEXPECTED", title: "An unexpected fault", detail: "PrismaClientKnownRequestError P2002" });
    expect(JSON.stringify(e)).not.toMatch(/0123456789|accountNumber/);
    const plain = entryFor({ message: "boom with a secret", problem: UNEXPECTED, error: new TypeError("boom with a secret") });
    expect(plain.detail).toBe("TypeError");
    expect(JSON.stringify(plain)).not.toContain("secret");
  });
  it("a code or class name that is not plain letters and digits is not stored", () => {
    const err = Object.assign(new Error("x"), { name: "Weird name <script>", code: "P2002; drop" });
    const e = entryFor({ message: "x", problem: UNEXPECTED, error: err });
    expect(e.detail).toBe("Error");
  });
  it("every kind it can produce is one the table allows", () => {
    for (const p of [null, INPUT_INVALID, ALREADY_EXISTS, PERMISSION_DENIED, UNEXPECTED, { code: "NOT_FOUND", title: "x" }]) expect(ERROR_KINDS).toContain(entryFor({ message: "m", problem: p }).kind);
  });
  it("source and permission are optional and never invented", () => {
    const e = entryFor({ message: "m", problem: null });
    expect(e.source).toBeNull();
    expect(e.permission).toBeNull();
  });
});

import { summariseErrors } from "@/lib/error-log";
describe("the page's summary groups by problem and where it came from", () => {
  const day = new Date("2026-12-10T00:00:00Z");
  const r = (o: Partial<Parameters<typeof summariseErrors>[0][number]>) => ({ code: "NOT_FOUND", title: "Not found", kind: "BUSINESS", source: "payroll.ts", count: 1, userId: "u1", lastSeenAt: day, ...o });
  it("adds counts, counts each person once, and keeps the latest time", () => {
    const later = new Date("2026-12-12T09:00:00Z");
    const s = summariseErrors([r({ count: 3, userId: "u1" }), r({ count: 2, userId: "u2", lastSeenAt: later }), r({ count: 4, userId: "u1" })]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ code: "NOT_FOUND", source: "payroll.ts", total: 9, people: 2, lastSeenAt: later });
  });
  it("keeps a different source or code apart, biggest total first", () => {
    const s = summariseErrors([r({ count: 1 }), r({ source: "leave.ts", count: 5 }), r({ code: "ALREADY_EXISTS", title: "Already exists", kind: "DUPLICATE", count: 2 })]);
    expect(s.map((x) => `${x.code}@${x.source}:${x.total}`)).toEqual(["NOT_FOUND@leave.ts:5", "ALREADY_EXISTS@payroll.ts:2", "NOT_FOUND@payroll.ts:1"]);
  });
  it("nothing in, nothing out", () => {
    expect(summariseErrors([])).toEqual([]);
  });
});
