import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * docs/plans/unordered-reads-fixes.md, part D (the founder's answer 5, 2026-12-18): a database read that takes a LIMITED number of rows (\`take\`) with no \`orderBy\` takes whichever rows the database
 * happens to return first, which it does not promise and which changes when a record is edited. This reads the source and fails on any \`findMany\` that has \`take\` and no \`orderBy\`, unless the
 * call is in the short, reasoned allow-list below. It is a text check, not a parser: it looks at the call's own argument text (balanced brackets), and skips calls whose argument is not an object written in place.
 */
const ROOT = join(__dirname, "..", "..", "src");

/** Allowed on purpose. Each entry: "path:the first 60 characters of the call", then the reason. Keep it short; an order is almost always the better answer. */
const ALLOWED: Record<string, string> = {};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

/** The text between the brackets that open right after \`from\` (which points at the "("), balanced; strings and comments are not special-cased beyond skipping quotes. */
function balanced(src: string, from: number): string | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return src.slice(from + 1, i);
    }
  }
  return null;
}

/** The argument object with everything nested inside it blanked out, so only its own top-level keys are left to look at (a \`take: 1\` inside a nested select is the relation's, not the read's). */
function topLevel(args: string): string {
  let depth = 0;
  let quote: string | null = null;
  let out = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (depth === 1) out += c;
  }
  return out;
}

/** Every \`findMany(\` call that has a top-level \`take\` and no top-level \`orderBy\` in its own argument text. */
export function unorderedLimitedReads(src: string): { index: number; text: string }[] {
  const found: { index: number; text: string }[] = [];
  const re = /\.findMany\(/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const open = m.index + m[0].length - 1;
    const args = balanced(src, open);
    if (args === null || !args.trimStart().startsWith("{")) continue;
    const own = topLevel(args);
    if (/\btake\s*:/.test(own) && !/\borderBy\s*:/.test(own)) found.push({ index: m.index, text: args.replace(/\s+/g, " ").slice(0, 60) });
  }
  return found;
}

describe("the checker itself", () => {
  it("flags a take with no orderBy", () => {
    expect(unorderedLimitedReads("await db.x.findMany({ where: { a: 1 }, take: 5 });")).toHaveLength(1);
  });
  it("accepts a take with an orderBy, and a read with no take", () => {
    expect(unorderedLimitedReads("await db.x.findMany({ where: { a: 1 }, orderBy: { id: 'asc' }, take: 5 });")).toEqual([]);
    expect(unorderedLimitedReads("await db.x.findMany({ where: { a: 1 } });")).toEqual([]);
  });
  it("looks only at the call's own arguments, not at a later call", () => {
    expect(unorderedLimitedReads("await db.x.findMany({ where: { a: 1 } }); await db.y.findFirst({ take: 1 });")).toEqual([]);
  });
  it("a take inside a nested select belongs to the relation, not to the read; an orderBy inside a nested select does not order the read", () => {
    expect(unorderedLimitedReads("db.x.findMany({ where: { a: 1 }, select: { retries: { select: { id: true }, take: 1 } } })")).toEqual([]);
    expect(unorderedLimitedReads("db.x.findMany({ where: { a: 1 }, take: 5, select: { rows: { orderBy: { id: 'asc' } } } })")).toHaveLength(1);
  });
  it("is not fooled by a nested findMany or a nested bracket in a where", () => {
    expect(unorderedLimitedReads("db.x.findMany({ where: { id: { in: [1, 2, (3)] } }, orderBy: { id: 'asc' }, take: 5 })")).toEqual([]);
    expect(unorderedLimitedReads("db.x.findMany({ where: { id: { in: [1, 2, (3)] } }, take: 5 })")).toHaveLength(1);
  });
});

describe("every limited read in src has an order", () => {
  it("has no findMany with take and no orderBy outside the reasoned allow-list", () => {
    const bad: string[] = [];
    for (const f of files(ROOT)) {
      const src = readFileSync(f, "utf8");
      for (const h of unorderedLimitedReads(src)) {
        const key = `${relative(ROOT, f).replace(/\\/g, "/")}:${h.text}`;
        if (!(key in ALLOWED)) bad.push(`${key}  (line ${src.slice(0, h.index).split("\n").length})`);
      }
    }
    expect(bad, "These reads take a limited number of rows in no order. Add an orderBy (oldest first, then id), or list the call in ALLOWED with the reason.").toEqual([]);
  });
});
