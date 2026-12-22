import { SHOTS } from "../../scripts/manual/manifest";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadChapters, CHAPTER_DIR } from "@/lib/help/chapters";
import { checkChapterText } from "@/lib/help/content-rules";
import { parseMarkdown, type Block, type Inline } from "@/lib/help/markdown";
import { isReviewed } from "@/lib/help/chapter";
import { discoverPages, matchPage } from "../../scripts/routes";

/**
 * The real chapters in docs/manual/chapters, held to the plan's rules (docs/plans/user-manual.md, sections 4 and 6): well-formed, no unreviewed text posing as reviewed,
 * only invented data, no statutory figure, every link and picture leads somewhere that exists.
 */
const chapters = loadChapters();
const pages = discoverPages();
const ROOT = path.resolve(__dirname, "..", "..");

const walkInline = (inl: Inline[], f: (i: Inline) => void) => inl.forEach((i) => { f(i); if (i.t === "strong" || i.t === "em" || i.t === "link") walkInline(i.c, f); });
const walkBlocks = (bs: Block[], f: (i: Inline) => void) => {
  for (const b of bs) {
    if (b.t === "heading" || b.t === "p") walkInline(b.c, f);
    else if (b.t === "ul" || b.t === "ol") b.items.forEach((it) => walkBlocks(it, f));
    else if (b.t === "table") [b.head, ...b.rows].forEach((row) => row.forEach((cell) => walkInline(cell, f)));
    else if (b.t === "note") walkBlocks(b.c, f);
  }
};

describe("the chapters on disk", () => {
  it("exist, and the first release has the Getting started chapter", () => {
    expect(fs.existsSync(CHAPTER_DIR)).toBe(true);
    expect(chapters.length).toBeGreaterThan(0);
    expect(chapters.map((c) => c.slug)).toContain("getting-started");
  });
  it("have unique slugs", () => {
    const slugs = chapters.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
  it("are all still Draft: nobody but the founder marks a chapter reviewed", () => {
    // M1 ships the shell and the first chapter; the founder reviews it later. When he does, this test is changed in the same commit that sets reviewedBy and reviewedOn.
    for (const c of chapters) expect(isReviewed(c), c.slug).toBe(false);
  });
  it("break none of the content rules (synthetic data only, no statutory figure, no raw HTML)", () => {
    for (const c of chapters) expect(checkChapterText(c.body), c.slug).toEqual([]);
  });
  it("link only to chapters and app pages that exist, and to sections that exist", () => {
    const slugs = new Set(chapters.map((c) => c.slug));
    const bad: string[] = [];
    for (const c of chapters) {
      const blocks = parseMarkdown(c.body);
      const ids = new Set(blocks.flatMap((b) => (b.t === "heading" ? [b.id] : [])));
      walkBlocks(blocks, (i) => {
        if (i.t !== "link") return;
        const h = i.href;
        if (h.startsWith("#")) {
          if (!ids.has(h.slice(1))) bad.push(`${c.slug}: section ${h}`);
        } else if (h.startsWith("/help/")) {
          if (!slugs.has(h.slice("/help/".length).split("#")[0])) bad.push(`${c.slug}: chapter ${h}`);
        } else if (h.startsWith("/")) {
          if (!matchPage(pages, h.split("#")[0].split("?")[0])) bad.push(`${c.slug}: page ${h}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
  it("cite only pictures that exist, and no picture in the folder is left over (cited by a chapter, or listed in the picture manifest)", () => {
    const cited = new Set<string>();
    for (const c of chapters) walkBlocks(parseMarkdown(c.body), (i) => { if (i.t === "image") cited.add(i.src); });
    for (const src of cited) expect(fs.existsSync(path.join(ROOT, "public", src)), src).toBe(true);
    const dir = path.join(ROOT, "public", "manual", "img");
    const present = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith(".")).map((f) => `/manual/img/${f}`) : [];
    // Step M2 takes the pictures before step M4 writes the chapters that use them, so a picture is also accepted when the manifest lists it
    // (scripts/manual/manifest.ts, checked in manual-shots-manifest.test.ts). What is still refused: a stray file that nothing lists or cites.
    const listed = new Set(SHOTS.map((x) => `/manual/img/${x.id}.png`));
    expect(present.filter((p) => !cited.has(p) && !listed.has(p))).toEqual([]);
  });
});

describe("the Help pages are registered", () => {
  it("/help and a chapter page exist and ask only for a signed-in user (the chapter itself is checked against the role)", () => {
    expect(matchPage(pages, "/help")?.perm).toBeNull();
    expect(matchPage(pages, "/help/getting-started")?.route).toBe("/help/[slug]");
    expect(matchPage(pages, "/help/getting-started")?.perm).toBeNull();
  });
});
