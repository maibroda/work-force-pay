import { describe, expect, it } from "vitest";
import { compareLatestStarting, latestStarting } from "@/lib/dates";

/**
 * docs/plans/unordered-reads-fixes.md, part A: when two effective-dated records (a contract rate, a person's own pay rate, a salary override) start on the same day, the one ENTERED LAST applies,
 * then the higher id: one rule, whichever way round the database returns the rows. Pure: no database.
 */
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string) => new Date(iso);
const row = (id: string, from: string, createdAt: string) => ({ id, effectiveFrom: d(from), createdAt: at(createdAt) });

describe("latestStarting", () => {
  it("the later start wins, even when the earlier start was entered later", () => {
    const rows = [row("a", "2026-01-01", "2026-12-01T10:00:00Z"), row("b", "2026-06-01", "2026-02-01T10:00:00Z")];
    expect(latestStarting(rows)!.id).toBe("b");
  });

  it("on the same start day, the one entered last wins", () => {
    const rows = [row("a", "2026-06-01", "2026-06-01T09:00:00Z"), row("b", "2026-06-01", "2026-06-01T11:00:00Z"), row("c", "2026-06-01", "2026-06-01T10:00:00Z")];
    expect(latestStarting(rows)!.id).toBe("b");
  });

  it("on the same start day and the same moment, the higher id wins", () => {
    const rows = [row("a", "2026-06-01", "2026-06-01T09:00:00Z"), row("c", "2026-06-01", "2026-06-01T09:00:00Z"), row("b", "2026-06-01", "2026-06-01T09:00:00Z")];
    expect(latestStarting(rows)!.id).toBe("c");
  });

  it("gives the same answer whichever way round the rows arrive", () => {
    const rows = [row("a", "2026-06-01", "2026-06-01T09:00:00Z"), row("b", "2026-06-01", "2026-06-01T11:00:00Z"), row("c", "2026-03-01", "2026-12-01T09:00:00Z")];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0], [0, 2, 1], [2, 0, 1]]) expect(latestStarting(order.map((i) => rows[i]))!.id).toBe("b");
  });

  it("gives nothing for no rows, and does not change the list it is given", () => {
    expect(latestStarting([])).toBeNull();
    const rows = [row("a", "2026-01-01", "2026-01-01T00:00:00Z"), row("b", "2026-02-01", "2026-01-01T00:00:00Z")];
    latestStarting(rows);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("treats a row without an entry time as entered at the earliest possible moment, so it never beats one that has one", () => {
    const rows = [{ id: "a", effectiveFrom: d("2026-06-01") }, row("b", "2026-06-01", "2026-06-01T09:00:00Z")];
    expect(latestStarting(rows)!.id).toBe("b");
  });

  it("is a consistent order: a before b means b after a", () => {
    const rows = [row("a", "2026-06-01", "2026-06-01T09:00:00Z"), row("b", "2026-06-01", "2026-06-01T11:00:00Z"), row("c", "2026-03-01", "2026-12-01T09:00:00Z"), row("d", "2026-06-01", "2026-06-01T11:00:00Z")];
    for (const x of rows) for (const y of rows) expect(Math.sign(compareLatestStarting(x, y)) + Math.sign(compareLatestStarting(y, x))).toBe(0);
  });
});
