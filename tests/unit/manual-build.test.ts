/**
 * User manual step M3 (plan docs/plans/user-manual.md, sections 5 and 7): the PDF and Word files are built from the same chapters as the Help Centre. No browser and no database
 * here: these check which chapters go into which file, what is changed for paper, and what is inside the Word file. The PDF itself is opened and looked at by hand.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { canReadChapter } from "@/lib/help/access";
import { AUDIENCES } from "@/lib/help/audiences";
import { parseChapter, type Chapter } from "@/lib/help/chapter";
import { loadChapters } from "@/lib/help/chapters";
import { parseMarkdown } from "@/lib/help/markdown";
import { assertClean, booksFor, forPrint, readPicture, type Book } from "../../scripts/manual/book";
import { findChrome } from "../../scripts/manual/chrome";
import { bookDocx } from "../../scripts/manual/docx-writer";
import { bookHtml } from "../../scripts/manual/print-html";

const ROOT = path.resolve(__dirname, "../..");
const PUBLIC = path.join(ROOT, "public");
const INFO = { builtOn: "2026-12-22", version: "abc1234", publicDir: PUBLIC };

function chapter(file: string, header: Record<string, string>, body: string): Chapter {
  const h = { title: "Sample", summary: "One sentence.", audiences: "[all]", order: "10", ...header };
  return parseChapter(`---\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${body}\n`, file);
}

const BODY = [
  "# Sample",
  "",
  "Open [My security](/settings/security), read [the law](https://example.test/law) or go to [the list](#the-list).",
  "",
  "## The list",
  "",
  "1. First thing",
  "2. Second thing",
  "",
  "Then again:",
  "",
  "1. Another first",
  "",
  "- A bullet with **bold** words",
  "",
  "| Who | Does |",
  "| --- | --- |",
  "| Maker | Prepares |",
  "",
  "> **Note.** Two people.",
  "",
  "![The dashboard](/manual/img/dashboard.png)",
].join("\n");

const sample = chapter("10-sample.md", {}, BODY);
const reviewed = chapter("20-checked.md", { title: "Checked", order: "20", status: "reviewed", reviewedBy: "A Reviewer", reviewedOn: "2026-12-21" }, "Words.");
const staffOnly = chapter("30-staff.md", { title: "Payroll run", order: "30", audiences: "[payroll_officer]" }, "Internal controls.");
const clientOnly = chapter("40-portal.md", { title: "Portal", order: "40", audiences: "[client]" }, "Your payroll.");
const book = (chapters: Chapter[]): Book => ({ file: "manual-full", subtitle: "The whole manual", audience: null, chapters });

async function unzip(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const text = (name: string) => zip.file(name)!.async("string");
  return { names: Object.keys(zip.files), doc: await text("word/document.xml"), rels: await text("word/_rels/document.xml.rels"), core: await text("docProps/core.xml") };
}

describe("which chapters go into which file", () => {
  const books = booksFor([clientOnly, staffOnly, reviewed, sample]);
  const byFile = (f: string) => books.find((b) => b.file === f)!.chapters.map((c) => c.slug);

  it("makes the full manual and one booklet for each of the eight audiences", () => {
    expect(books.map((b) => b.file)).toEqual(["manual-full", ...AUDIENCES.map((a) => `manual-${a.replace(/_/g, "-")}`)]);
  });

  it("puts every chapter in the full manual, in order", () => {
    expect(byFile("manual-full")).toEqual(["sample", "checked", "staff", "portal"]);
  });

  it("never puts a staff chapter into the client booklet: the same rule as the Help Centre", () => {
    expect(byFile("manual-client")).toEqual(["sample", "checked", "portal"]);
    for (const role of ["CLIENT_APPROVER", "CLIENT_HR"] as const) for (const c of books.find((b) => b.file === "manual-client")!.chapters) expect(canReadChapter(role, c)).toBe(true);
  });

  it("gives an audience the general chapters and its own", () => {
    expect(byFile("manual-payroll-officer")).toEqual(["sample", "checked", "staff"]);
    expect(byFile("manual-auditor")).toEqual(["sample", "checked"]);
  });

  it("leaves out a booklet that would be empty", () => {
    expect(booksFor([staffOnly]).map((b) => b.file)).toEqual(["manual-full", "manual-payroll-officer"]);
  });
});

describe("what changes for a file that is not the app", () => {
  const out = forPrint(parseMarkdown(sample.body), sample);
  const flat = JSON.stringify(out);

  it("keeps the words of a link into the app and drops the address, which would lead nowhere in a file", () => {
    expect(flat).toContain("My security");
    expect(flat).not.toContain("/settings/security");
  });

  it("keeps https links, and keeps section links inside their own chapter", () => {
    expect(flat).toContain("https://example.test/law");
    expect(flat).toContain('"href":"#sample--the-list"');
    expect(flat).toContain('"id":"sample--the-list"');
  });

  it("drops the body's own title line, so the chapter title is not printed twice", () => {
    expect(out[0].t).toBe("p");
  });
});

describe("the page the PDF is printed from", () => {
  const html = bookHtml(book([sample, reviewed]), INFO);

  it("carries the draft band on a draft chapter and the reviewer's name on a reviewed one", () => {
    expect(html.match(/Draft, not yet reviewed\./g)).toHaveLength(1);
    expect(html).toContain("A Reviewer");
    expect(html).toContain("2026-12-21");
  });

  it("holds its pictures inside itself and asks nothing of the network or the app", () => {
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain('src="/');
    expect(html).not.toContain('href="/');
    expect(html).not.toContain("<script");
  });

  it("does not leave a picture to be loaded later: a printed page is never scrolled, so it would print blank", () => {
    expect(html).not.toContain('loading="lazy"');
  });

  it("says when and from which version it was built", () => {
    expect(html).toContain("2026-12-22");
    expect(html).toContain("abc1234");
  });

  it("never treats a chapter's words as markup", () => {
    const odd = chapter("10-odd.md", { title: "A <b>title</b>" }, "Words <img src=x onerror=alert(1)> here.");
    const page = bookHtml(book([odd]), INFO);
    expect(page).not.toContain("<b>title");
    expect(page).not.toContain("<img src=x");
  });
});

describe("the Word file", () => {
  it("has real headings, tables, numbered lists, the picture and the draft band", async () => {
    const z = await unzip(await bookDocx(book([sample]), INFO));
    expect(z.doc).toContain('w:val="Heading1"');
    expect(z.doc).toContain('w:val="Heading2"');
    expect(z.doc).toContain("<w:tbl>");
    expect(z.doc).toContain("Draft, not yet reviewed.");
    expect(z.names.some((n) => /^word\/media\/.+\.png$/.test(n))).toBe(true);
  });

  it("starts each numbered list again at 1", async () => {
    const z = await unzip(await bookDocx(book([sample]), INFO));
    const ids = [...z.doc.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
    // two numbered lists and one bullet list: three different numberings
    expect(new Set(ids).size).toBe(3);
  });

  it("links only to https addresses and to its own sections, never into the app or to a file on this computer", async () => {
    const z = await unzip(await bookDocx(book([sample]), INFO));
    const targets = [...z.rels.matchAll(/Target="([^"]+)"[^>]*TargetMode="External"/g)].map((m) => m[1]);
    expect(targets).toEqual(["https://example.test/law"]);
    expect(z.doc).toContain("w:anchor=");
    expect(z.doc + z.rels).not.toContain("/settings/security");
  });

  it("names no person as its author", async () => {
    const z = await unzip(await bookDocx(book([sample]), INFO));
    expect(z.core).toContain("<dc:creator>WorkforcePay</dc:creator>");
  });
});

describe("refusing to build", () => {
  it("stops when a chapter cites a picture that is not there, naming it", async () => {
    const gone = chapter("10-gone.md", {}, "![x](/manual/img/no-such-picture.png)");
    expect(() => readPicture("/manual/img/no-such-picture.png", PUBLIC)).toThrow(/no-such-picture/);
    expect(() => bookHtml(book([gone]), INFO)).toThrow(/no-such-picture/);
    await expect(bookDocx(book([gone]), INFO)).rejects.toThrow(/no-such-picture/);
  });

  it("stops when a chapter breaks a content rule, naming the chapter and line", () => {
    const bad = chapter("10-bad.md", {}, "PAYE starts at 7% here.");
    expect(() => assertClean([bad])).toThrow(/bad.*statutory-figure/s);
    expect(() => assertClean(loadChapters())).not.toThrow();
  });
});

describe("finding Chrome for the PDF", () => {
  it("takes CHROMIUM_PATH when it exists and refuses a wrong one", () => {
    expect(findChrome({ CHROMIUM_PATH: "/x/chrome" }, () => true)).toBe("/x/chrome");
    expect(() => findChrome({ CHROMIUM_PATH: "/x/chrome" }, () => false)).toThrow(/CHROMIUM_PATH/);
  });

  it("says there is none rather than downloading one", () => {
    expect(() => findChrome({}, () => false)).toThrow(/Nothing is downloaded/);
  });
});

describe("the command itself", () => {
  it("builds every Word file from the real chapters with no database and no environment", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-manual-"));
    try {
      const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), "--tsconfig", "scripts/manual/tsconfig.json", "scripts/manual/build.ts", "--no-pdf", "--out", out], {
        cwd: ROOT,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "test" },
        encoding: "utf8",
      });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      const files = ["manual-full", ...AUDIENCES.map((a) => `manual-${a.replace(/_/g, "-")}`)];
      expect(fs.readdirSync(out).sort()).toEqual([...files.map((f) => `${f}.docx`), "manifest.json"].sort());
      // the record the app decides downloads from: what went into each file, and which formats were made
      const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
      expect(Object.keys(manifest.books).sort()).toEqual([...files].sort());
      expect(manifest.books["manual-full"].formats).toEqual(["docx"]);
      expect(manifest.books["manual-full"].chapters).toEqual(loadChapters().map((c) => ({ slug: c.slug, audiences: c.audiences })));
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
