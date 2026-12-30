import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parsePatch } from "@/lib/parse-patch";

const schema = z.object({ name: z.string().min(2), days: z.coerce.number().default(30), mandatory: z.boolean().default(true), note: z.string().optional().transform((v) => v || undefined) });

describe("parsePatch", () => {
  it("returns only what was sent: no starting value is filled in", () => {
    expect(parsePatch(schema, {})).toEqual({});
    expect(parsePatch(schema, { mandatory: false })).toEqual({ mandatory: false });
  });

  it("still checks and converts what was sent", () => {
    expect(parsePatch(schema, { days: "5" as never })).toEqual({ days: 5 });
    expect(() => parsePatch(schema, { name: "a" })).toThrow();
  });

  it("keeps a field sent as blank, so it can be cleared", () => {
    const out = parsePatch(schema, { note: "" });
    expect("note" in out).toBe(true);
    expect(out.note).toBeUndefined();
  });

  // zod 4's partial() fills starting values in, so every partial update has to go through parsePatch
  it("is the only way the services take part of a form", () => {
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const direct = files(path.join(process.cwd(), "src")).filter((f) => !f.endsWith("parse-patch.ts") && /\.partial\(\)[^;]*\.parse\(/.test(fs.readFileSync(f, "utf8")));
    expect(direct.map((f) => path.basename(f))).toEqual([]);
  });
});
