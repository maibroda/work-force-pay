import { describe, expect, it, vi } from "vitest";
import { uid } from "../uid";

// uid() is the tag that hundreds of integration tests put into unique-constrained columns (user emails, client codes, contract numbers). The old one,
// Math.random().toString(36).slice(2, 7), had about 60 million values and sometimes fewer than 5 characters; on 2026-12-10 two users got the same tag in CI
// ("Unique constraint failed on the fields: (email)"). These tests pin the replacement: no repeats, and a shape every existing column and format still accepts.

describe("uid()", () => {
  it("returns no duplicate in 100,000 calls", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100_000; i++) seen.add(uid());
    expect(seen.size).toBe(100_000);
  });

  it("always returns 5 to 8 upper-case letters and digits", () => {
    for (let i = 0; i < 100_000; i++) expect(uid()).toMatch(/^[A-Z0-9]{5,8}$/);
  });

  it("stays unique when two tags are joined, as `${uid()}${uid()}` is in many tests", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50_000; i++) seen.add(`${uid()}${uid()}`);
    expect(seen.size).toBe(50_000);
  });

  it("uses every counter value once and then refuses to repeat (fresh copy of the module, so the count starts at zero)", async () => {
    vi.resetModules();
    const { uid: fresh } = await import("../uid");
    const SPACE = 36 ** 4;
    const used = new Uint8Array(SPACE);
    for (let i = 0; i < SPACE; i++) {
      const tag = fresh();
      if (!/^[A-Z0-9]{8}$/.test(tag)) throw new Error(`Bad tag shape: ${tag}`);
      const counter = parseInt(tag.slice(4), 36);
      if (used[counter]) throw new Error(`Counter value ${counter} came out twice (call ${i})`);
      used[counter] = 1;
    }
    expect(() => fresh()).toThrow(/would start repeating/);
  });
});
