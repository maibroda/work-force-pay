import { describe, expect, it } from "vitest";
import { compareNewestStart, latestStarting } from "@/lib/dates";

/**
 * docs/plans/unordered-reads-fixes.md (the founder's answer 1, 2026-12-18): of the rates in force on a day, the one that STARTED latest applies; if two start on the same day, the one
 * ENTERED last applies (createdAt), and if they were entered at the same moment, the higher id. Whatever order the database returned the rows in, the answer is the same.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string) => new Date(iso);
const row = (id: string, from: string, entered: string) => ({ id, effectiveFrom: day(from), createdAt: at(entered) });

describe("latestStarting", () => {
  it("a later start beats an earlier one, however they are listed", () => {
    const a = row("a", "2027-01-01", "2026-12-01T09:00:00Z");
    const b = row("b", "2027-03-01", "2026-11-01T09:00:00Z");
    expect(latestStarting([a, b])?.id).toBe("b");
    expect(latestStarting([b, a])?.id).toBe("b");
  });

  it("on the same start date the one entered last wins, whichever way round they are listed (120,000 entered on 20 February, 125,000 entered on 25 February)", () => {
    const first = { ...row("x1", "2027-03-01", "2027-02-20T08:00:00Z"), agreed: 120000 };
    const correction = { ...row("x2", "2027-03-01", "2027-02-25T08:00:00Z"), agreed: 125000 };
    expect(latestStarting([first, correction])?.agreed).toBe(125000);
    expect(latestStarting([correction, first])?.agreed).toBe(125000);
  });

  it("entered at the same moment as well: the higher id wins, in either order", () => {
    const a = row("id-1", "2027-03-01", "2027-02-20T08:00:00Z");
    const b = row("id-2", "2027-03-01", "2027-02-20T08:00:00Z");
    expect(latestStarting([a, b])?.id).toBe("id-2");
    expect(latestStarting([b, a])?.id).toBe("id-2");
  });

  it("the answer is the same for every ordering of the rows", () => {
    const rows = [row("a", "2027-03-01", "2027-02-01T00:00:00Z"), row("b", "2027-03-01", "2027-02-02T00:00:00Z"), row("c", "2027-03-01", "2027-02-02T00:00:00Z"), row("d", "2027-02-01", "2027-02-09T00:00:00Z")];
    const perms = [[0, 1, 2, 3], [3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]].map((p) => p.map((i) => rows[i]));
    expect(new Set(perms.map((p) => latestStarting(p)?.id))).toEqual(new Set(["c"]));
  });

  it("gives nothing when there are no rows, and leaves the input list unchanged", () => {
    expect(latestStarting([])).toBeNull();
    const rows = [row("a", "2027-01-01", "2027-01-01T00:00:00Z"), row("b", "2027-02-01", "2027-01-01T00:00:00Z")];
    latestStarting(rows);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("rows with no entry time or id (older fixtures) still compare by start date, and equal rows compare as equal", () => {
    const a = { effectiveFrom: day("2027-01-01") };
    const b = { effectiveFrom: day("2027-02-01") };
    expect(latestStarting([a, b])).toBe(b);
    expect(compareNewestStart(a, { effectiveFrom: day("2027-01-01") })).toBe(0);
  });

  it("compareNewestStart is consistent: a before b means b after a", () => {
    const rows = [row("a", "2027-03-01", "2027-02-01T00:00:00Z"), row("b", "2027-03-01", "2027-02-02T00:00:00Z"), row("c", "2027-01-01", "2027-02-02T00:00:00Z")];
    for (const x of rows) for (const y of rows) expect(Math.sign(compareNewestStart(x, y)) + Math.sign(compareNewestStart(y, x))).toBe(0);
  });
});
