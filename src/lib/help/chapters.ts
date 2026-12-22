import fs from "node:fs";
import path from "node:path";
import { parseChapter, type Chapter } from "./chapter";

/**
 * Reads the chapters from docs/manual/chapters (the one source of the manual: plan docs/plans/user-manual.md, section 5). Files are read from the project folder on each call; there
 * are few, small ones. A chapter that does not parse stops the page with a message naming the file, so a broken chapter is found at once and never half shown.
 */
export const CHAPTER_DIR = path.join(process.cwd(), "docs", "manual", "chapters");

export function loadChapters(dir: string = CHAPTER_DIR): Chapter[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parseChapter(fs.readFileSync(path.join(dir, f), "utf8"), f));
}

export function findChapter(slug: string, dir: string = CHAPTER_DIR): Chapter | undefined {
  return loadChapters(dir).find((c) => c.slug === slug);
}
