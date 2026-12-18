import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * docs/plans/unordered-reads-fixes.md (answer 5): a database read that takes a LIMITED number of rows with no order picks an arbitrary subset, and which rows it picks can change from one
 * run to the next. This test fails when any `findMany` in src/ has `take` but no `orderBy` of its own (an `orderBy` nested inside an `include` only orders the child rows and does not count).
 * To allow a deliberate case, add "path:line-text" to ALLOWED with the reason; the list is empty because every case found was given an order.
 */
const ALLOWED: Record<string, string> = {};

/** The calls in `src` that read with `take` and no top-level `orderBy`: one entry per call, `line` is 1-based. */
export function unorderedTakes(src: string): Array<{ line: number }> {
  const out: Array<{ line: number }> = [];
  const re = /\.findMany\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length;
    let depth = 1;
    let brace = 0;
    let inS: string | null = null;
    let take = false;
    let order = false;
    for (; i < src.length && depth > 0; i++) {
      const c = src[i];
      if (inS) {
        if (c === "\\") i++;
        else if (c === inS) inS = null;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        inS = c;
        continue;
      }
      if (c === "/" && src[i + 1] === "/") {
        while (i < src.length && src[i] !== "\n") i++;
        continue;
      }
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "{") brace++;
      else if (c === "}") brace--;
      else if (brace === 1 && depth === 1 && /[\s,{]/.test(src[i - 1])) {
        if (src.startsWith("take", i) && /[\s:,}]/.test(src[i + 4])) take = true;
        if (src.startsWith("orderBy", i) && /[\s:,}]/.test(src[i + 7])) order = true;
      }
    }
    if (take && !order) out.push({ line: src.slice(0, m.index).split("\n").length });
  }
  return out;
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));

describe("no read takes a limited number of rows without an order", () => {
  it("the detector sees a take with no order, and ignores an ordered one and an order that is only inside an include", () => {
    expect(unorderedTakes("const a = await db.x.findMany({ where: { id: 1 }, take: 10 });")).toHaveLength(1);
    expect(unorderedTakes("const a = await db.x.findMany({ where: { id: 1 }, orderBy: { id: 'asc' }, take: 10 });")).toHaveLength(0);
    expect(unorderedTakes("await db.x.findMany({ include: { kids: { orderBy: { id: 'asc' }, take: 1 } } })")).toHaveLength(0); // take is nested, not on this read
    expect(unorderedTakes("await db.x.findMany({ include: { kids: { orderBy: { id: 'asc' } } }, take: 5 })")).toHaveLength(1); // the order is only on the children
    expect(unorderedTakes("await db.x.findMany({ where: { status: 'OPEN' } })")).toHaveLength(0); // no take: everything is read
    expect(unorderedTakes("await db.x.findMany({\n  where: { a: 1 },\n  take: CAP,\n});")).toEqual([{ line: 1 }]);
  });

  it("every findMany in src with take has its own orderBy", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      const src = readFileSync(f, "utf8");
      if (!src.includes(".findMany(")) continue;
      const lines = src.split("\n");
      for (const { line } of unorderedTakes(src)) {
        const key = `${f.replace(/\\/g, "/")}:${lines[line - 1].trim()}`;
        if (!(key in ALLOWED)) bad.push(`${f.replace(/\\/g, "/")}:${line}`);
      }
    }
    expect(bad, "These reads take a limited number of rows in no order. Add an orderBy (oldest first, then id).").toEqual([]);
  });
});
