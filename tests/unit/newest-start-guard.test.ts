import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * docs/plans/version-tables-ties.md (answer 3): a database read that picks "the version in force" with `findFirst` ordered by the start date ALONE leaves two versions that start the same day to the
 * database's own order. This test fails when any `findFirst` in src/ has an `orderBy` on effectiveFrom or effectiveDate and no second key. The tie-break is `createdAt` then `id` (newest entered first,
 * see `latestStarting` in src/lib/dates.ts). To allow a deliberate case, add the file and a piece of the call's own line to ALLOWED, with the reason.
 */
const ALLOWED: Array<{ file: string; call: string; why: string }> = [
  { file: "src/server/services/price-book.ts", call: "softwarePriceBook.findFirst", why: "the price book has a unique key on (currency, effectiveFrom): two books cannot start the same day, so there is no tie to break" },
  { file: "src/server/services/policies.ts", call: "policyVersion.findFirst", why: "returns only the effective DATE of the latest policy wording; two rows with the same date give the same answer" },
];

/** The calls in `src` that are a `findFirst` ordered by a start date and nothing else; `line` is 1-based. */
export function startOnlyOrder(src: string): Array<{ line: number }> {
  const out: Array<{ line: number }> = [];
  const re = /\.findFirst\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length;
    let depth = 1;
    let brace = 0;
    let inS: string | null = null;
    let orderAt = -1;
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
      else if (brace === 1 && depth === 1 && /[\s,{]/.test(src[i - 1]) && src.startsWith("orderBy", i) && /[\s:,}]/.test(src[i + 7])) orderAt = i;
    }
    if (orderAt < 0) continue;
    // the order expression: from `orderBy` to the end of this call's top-level property
    let j = orderAt + 7;
    let b = 0;
    let p = 0;
    let k = 0;
    for (; j < src.length; j++) {
      const c = src[j];
      if (c === "{") b++;
      else if (c === "}") {
        if (b === 0) break;
        b--;
      } else if (c === "[") k++;
      else if (c === "]") k--;
      else if (c === "(") p++;
      else if (c === ")") {
        if (p === 0) break;
        p--;
      } else if (c === "," && b === 0 && k === 0 && p === 0) break;
    }
    const expr = src.slice(orderAt, j);
    const keys = expr.match(/\b(effectiveFrom|effectiveDate|createdAt|id|version|startsOn)\s*:/g) ?? [];
    const onStart = /\b(effectiveFrom|effectiveDate)\s*:/.test(expr);
    if (onStart && keys.length === 1) out.push({ line: src.slice(0, m.index).split("\n").length });
  }
  return out;
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));

describe("no findFirst picks a version by its start date alone", () => {
  it("the detector flags a start-only order, and ignores a second key, no order and a findMany", () => {
    expect(startOnlyOrder("await db.x.findFirst({ where: { a: 1 }, orderBy: { effectiveFrom: 'desc' } });")).toHaveLength(1);
    expect(startOnlyOrder("await db.x.findFirst({ where: { a: 1 }, orderBy: { effectiveDate: 'desc' }, select: { id: true } });")).toHaveLength(1);
    expect(startOnlyOrder("await db.x.findFirst({ orderBy: [{ effectiveFrom: 'desc' }] });")).toHaveLength(1);
    expect(startOnlyOrder("await db.x.findFirst({ orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] });")).toHaveLength(0);
    expect(startOnlyOrder("await db.x.findFirst({ orderBy: { createdAt: 'desc' } });")).toHaveLength(0); // not ordered by a start date
    expect(startOnlyOrder("await db.x.findFirst({ where: { a: 1 } });")).toHaveLength(0);
    expect(startOnlyOrder("await db.x.findMany({ orderBy: { effectiveFrom: 'desc' } });")).toHaveLength(0); // a list, not a pick
    expect(startOnlyOrder("await db.x.findFirst({\n  where: { a: 1 },\n  orderBy: { effectiveFrom: 'desc' },\n});")).toEqual([{ line: 1 }]);
  });

  it("every findFirst in src that orders by a start date has a second key", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      const src = readFileSync(f, "utf8");
      if (!src.includes(".findFirst(")) continue;
      const path = f.replace(/\\/g, "/");
      const lines = src.split("\n");
      for (const { line } of startOnlyOrder(src)) {
        if (ALLOWED.some((a) => a.file === path && lines[line - 1].includes(a.call))) continue;
        bad.push(`${path}:${line}`);
      }
    }
    expect(bad, "These reads pick a version by its start date alone. Add createdAt desc and id desc (see newestStartFirst() in src/lib/dates.ts).").toEqual([]);
  });
});
