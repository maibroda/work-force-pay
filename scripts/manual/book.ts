/**
 * User manual step M3 (plan docs/plans/user-manual.md, section 5): which chapters go into which file, and what has to change when a chapter leaves the app for paper.
 * Pure apart from reading a picture, so it is tested without a browser or a database (tests/unit/manual-build.test.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { AUDIENCES, AUDIENCE_LABELS, type Audience } from "../../src/lib/help/audiences";
import type { Chapter } from "../../src/lib/help/chapter";
import { checkChapterText } from "../../src/lib/help/content-rules";
import { safeImageSrc, type Block, type Inline } from "../../src/lib/help/markdown";

export interface Book {
  /** The file name without its extension. */
  file: string;
  subtitle: string;
  audience: Audience | null;
  chapters: Chapter[];
}

export interface BuildInfo {
  builtOn: string;
  version: string;
  publicDir: string;
}

const byOrder = (a: Chapter, b: Chapter) => a.order - b.order || a.title.localeCompare(b.title);

/**
 * The full manual, then one booklet per audience: the general chapters ("all") and the chapters that name the audience. For the client audience that is exactly what a client's own
 * person may open in the Help Centre (src/lib/help/access.ts), so a staff chapter can never be handed to a client. A booklet with nothing in it is left out.
 */
export function booksFor(chapters: Chapter[]): Book[] {
  const all = [...chapters].sort(byOrder);
  const books: Book[] = [{ file: "manual-full", subtitle: "The whole manual", audience: null, chapters: all }];
  for (const audience of AUDIENCES) {
    books.push({
      file: `manual-${audience.replace(/_/g, "-")}`,
      subtitle: `For: ${AUDIENCE_LABELS[audience]}`,
      audience,
      chapters: all.filter((c) => c.audiences.some((a) => a === "all" || a === audience)),
    });
  }
  return books.filter((b) => b.chapters.length > 0);
}

/** The build refuses what the content test refuses, because it can be run on a folder the tests have not seen. */
export function assertClean(chapters: Chapter[]): void {
  const problems = chapters.flatMap((c) => checkChapterText(`${c.title}\n${c.summary}\n${c.body}`).map((p) => `${c.slug}: ${p.rule} at line ${p.line}: ${p.text}`));
  if (problems.length) throw new Error(`The manual breaks its content rules, so nothing was built:\n${problems.join("\n")}`);
}

export function readPicture(src: string, publicDir: string): Buffer {
  if (!safeImageSrc(src)) throw new Error(`Not a manual picture: ${src}`);
  const file = path.join(publicDir, ...src.split("/").filter(Boolean));
  if (!fs.existsSync(file)) throw new Error(`A chapter cites a picture that is not there: ${src}. Take it with npm run manual:shots.`);
  return fs.readFileSync(file);
}

const words = (items: Inline[]): string => items.map((i) => (i.t === "text" || i.t === "code" ? i.v : "c" in i ? words(i.c) : "")).join("");

/**
 * A chapter's tree for a file: the body's own title line is dropped (the file prints the title itself), a link into the app keeps its words and loses its address (it would lead
 * nowhere from a document), and section names carry the chapter's name so that two chapters with a "Signing in" section do not collide in one file.
 */
export function forPrint(blocks: Block[], chapter: Pick<Chapter, "slug" | "title">): Block[] {
  const own = (id: string) => `${chapter.slug}--${id}`;
  const inline = (items: Inline[]): Inline[] =>
    items.flatMap((i): Inline[] => {
      if (i.t === "link") {
        if (i.href.startsWith("https://")) return [{ ...i, c: inline(i.c) }];
        if (i.href.startsWith("#")) return [{ ...i, href: `#${own(i.href.slice(1))}`, c: inline(i.c) }];
        return inline(i.c);
      }
      return i.t === "strong" || i.t === "em" ? [{ ...i, c: inline(i.c) }] : [i];
    });
  const block = (b: Block): Block => {
    switch (b.t) {
      case "heading":
        return { ...b, id: own(b.id), c: inline(b.c) };
      case "p":
        return { ...b, c: inline(b.c) };
      case "ul":
      case "ol":
        return { ...b, items: b.items.map((it) => it.map(block)) };
      case "table":
        return { ...b, head: b.head.map(inline), rows: b.rows.map((r) => r.map(inline)) };
      case "note":
        return { ...b, c: b.c.map(block) };
      default:
        return b;
    }
  };
  const first = blocks[0];
  const body = first?.t === "heading" && first.level === 1 && words(first.c).trim() === chapter.title.trim() ? blocks.slice(1) : blocks;
  return body.map(block);
}
