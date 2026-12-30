/**
 * The payroll journey chapters (plan docs/plans/user-manual.md, sections 3 and 4). Three things a reviewer cannot check by eye, so the build does:
 *
 *  - the roles-and-rights table is made from the app's own permissions, never typed;
 *  - in a journey chapter, **bold** means "a name on the screen", and it must really be in the app's code, so a renamed button fails here and not in a reader's hands;
 *  - every message quoted in an "If you see" table is one the app really shows.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Permission, type Role } from "@/lib/auth/permissions";
import { canReadChapter } from "@/lib/help/access";
import { parseChapter } from "@/lib/help/chapter";
import { loadChapters } from "@/lib/help/chapters";
import { expandGenerated, PAYROLL_RIGHTS, ROLE_NAMES } from "@/lib/help/generated";
import { parseMarkdown, type Block, type Inline } from "@/lib/help/markdown";

const ROOT = path.resolve(__dirname, "..", "..");
const walkFiles = (dir: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
};
// the app's own words. The Help Centre's code is left out so that nothing can "prove" itself
const SOURCE = walkFiles(path.join(ROOT, "src"))
  .filter((f) => !f.includes(`${path.sep}help${path.sep}`))
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");

const chapters = loadChapters();
const journey = chapters.filter((c) => c.journey === "payroll");

const text = (inl: Inline[]): string => inl.map((i) => (i.t === "text" || i.t === "code" ? i.v : i.t === "strong" || i.t === "em" || i.t === "link" ? text(i.c) : "")).join("");
const inlines = (bs: Block[], f: (i: Inline) => void) => {
  const walk = (list: Inline[]) => list.forEach((i) => { f(i); if (i.t === "strong" || i.t === "em" || i.t === "link") walk(i.c); });
  for (const b of bs) {
    if (b.t === "heading" || b.t === "p") walk(b.c);
    else if (b.t === "ul" || b.t === "ol") b.items.forEach((it) => inlines(it, f));
    else if (b.t === "table") [b.head, ...b.rows].forEach((row) => row.forEach(walk));
    else if (b.t === "note") inlines(b.c, f);
  }
};

describe("the roles table made from the permissions", () => {
  const rows = () => {
    const table = parseMarkdown(expandGenerated("{{payroll-roles}}", "x.md")).find((b) => b.t === "table");
    if (table?.t !== "table") throw new Error("no table");
    return table.rows.map((r) => [text(r[0]), text(r[1]).split(", ")] as const);
  };

  it("names, for each payroll right, exactly the roles that hold it", () => {
    expect(rows().map((r) => r[0])).toEqual(PAYROLL_RIGHTS.map((r) => r.label));
    for (const [n, [, names]] of rows().entries()) {
      const holders = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((role) => ROLE_PERMISSIONS[role].includes(PAYROLL_RIGHTS[n].permission));
      expect(names, PAYROLL_RIGHTS[n].permission).toEqual(holders.map((h) => ROLE_NAMES[h]));
    }
  });

  it("covers every step that must be separate on a payroll", () => {
    const listed = PAYROLL_RIGHTS.map((r) => r.permission);
    for (const p of ["payroll.run", "payroll.review", "payroll.approve", "payroll.lock", "payroll.issue", "payroll.override", "payment.manage", "payroll.reconcile", "payroll.inputs", "payroll.inputs.approve"] as Permission[]) expect(listed).toContain(p);
  });

  it("is put into a chapter when the chapter is read, and an unknown marker stops the build", () => {
    const c = parseChapter("---\ntitle: t\nsummary: s\naudiences: [all]\norder: 1\n---\nBefore.\n\n{{payroll-roles}}\n", "10-x.md");
    expect(c.body).toContain("| Payroll Administrator");
    expect(c.body).not.toContain("{{");
    expect(() => parseChapter("---\ntitle: t\nsummary: s\naudiences: [all]\norder: 1\n---\n{{nothing}}\n", "10-x.md")).toThrow(/nothing/);
    for (const x of chapters) expect(x.body, x.slug).not.toContain("{{");
  });
});

describe("the first release of the manual", () => {
  it("has a payroll journey chapter for the preparer, the checker and the approver, and the reference chapters", () => {
    for (const a of ["payroll_officer", "payroll_checker", "approver"] as const) expect(journey.some((c) => c.audiences.includes(a)), a).toBe(true);
    for (const slug of ["roles-and-rights", "glossary"]) expect(chapters.map((c) => c.slug)).toContain(slug);
  });

  // the founder, 2026-12-22 and 2026-12-30: a client's people read the chapters for everyone and the portal chapter, and nothing else
  it("opens to a client's own people Getting started and the portal chapter alone", () => {
    for (const role of ["CLIENT_APPROVER", "CLIENT_HR"] as const) expect(chapters.filter((c) => canReadChapter(role, c)).map((c) => c.slug)).toEqual(["getting-started", "client-portal"]);
  });

  it("uses bold in a journey chapter only for names that are really in the app", () => {
    const wrong: string[] = [];
    for (const c of journey) inlines(parseMarkdown(c.body), (i) => { if (i.t === "strong" && !SOURCE.includes(text(i.c))) wrong.push(`${c.slug}: ${text(i.c)}`); });
    expect(wrong).toEqual([]);
  });

  it("quotes, in every \"If you see\" table, only messages the app really shows", () => {
    const wrong: string[] = [];
    let quoted = 0;
    for (const c of journey)
      for (const b of parseMarkdown(c.body)) {
        if (b.t !== "table" || text(b.head[0]) !== "If you see") continue;
        for (const row of b.rows) {
          quoted += 1;
          const message = text(row[0]).replace(/^["“]|["”]$/g, "");
          if (!SOURCE.includes(message)) wrong.push(`${c.slug}: ${message}`);
        }
      }
    expect(wrong).toEqual([]);
    expect(quoted).toBeGreaterThan(10);
  });
});
