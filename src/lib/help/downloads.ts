/**
 * Downloading the manual from the Help Centre (plan docs/plans/user-manual.md, section 5 and the founder's answer 5; tests/unit/help-downloads.test.ts).
 *
 * The files are built by `npm run manual:build` into dist/manual, outside the public folder, with a record (manifest.json) of what went into each. This is ACCESS CONTROL:
 *
 *  - a file is yours only if you may open every chapter inside it in the Help Centre (src/lib/help/access.ts);
 *  - a client's own people get the client booklet and nothing else;
 *  - the record of the build AND the chapters as they are now must both allow it, so a chapter closed since the build closes the old file, and one opened since does not open it;
 *  - no record, or a broken one, means no downloads; a name is only ever looked up in the record, never turned into a path.
 */
import fs from "node:fs";
import path from "node:path";
import type { Role } from "@/lib/auth/permissions";
import { canReadChapter } from "./access";
import { isClientRole } from "./audiences";
import type { Chapter, ChapterAudience } from "./chapter";

export type ManualFormat = "pdf" | "docx";

export interface ManualBookRecord {
  subtitle: string;
  builtOn: string;
  version: string;
  formats: ManualFormat[];
  chapters: { slug: string; audiences: ChapterAudience[] }[];
}

export interface ManualManifest {
  books: Record<string, ManualBookRecord>;
}

export interface Download {
  file: string;
  subtitle: string;
  builtOn: string;
  version: string;
  formats: ManualFormat[];
}

export const MANIFEST_FILE = "manifest.json";
const CLIENT_BOOK = "manual-client";
const BOOK_NAME = /^manual-[a-z]+(?:-[a-z]+)*$/;
const MIME: Record<ManualFormat, string> = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

/** Asked for on each call: the folder the app runs in. */
export const manualDir = (): string => path.join(process.cwd(), "dist", "manual");

const isRecord = (b: unknown): b is ManualBookRecord => {
  const r = b as Partial<ManualBookRecord> | null;
  return (
    !!r &&
    typeof r.subtitle === "string" &&
    typeof r.builtOn === "string" &&
    typeof r.version === "string" &&
    Array.isArray(r.formats) &&
    r.formats.every((f) => f === "pdf" || f === "docx") &&
    Array.isArray(r.chapters) &&
    r.chapters.every((c) => !!c && typeof c.slug === "string" && Array.isArray(c.audiences) && c.audiences.every((a) => typeof a === "string"))
  );
};

/** The record of the built files. Anything that is missing, unreadable or not in the expected shape is left out. */
export function readManifest(dir: string = manualDir()): ManualManifest {
  const books: Record<string, ManualBookRecord> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), "utf8")) as { books?: Record<string, unknown> };
    for (const [name, b] of Object.entries(raw.books ?? {})) if (BOOK_NAME.test(name) && isRecord(b)) books[name] = b;
  } catch {
    // no record, or not readable: nothing is offered
  }
  return { books };
}

export function mayDownload(role: Role, file: string, book: ManualBookRecord, now: Chapter[]): boolean {
  if (isClientRole(role) && file !== CLIENT_BOOK) return false;
  if (book.chapters.length === 0) return false;
  return book.chapters.every((built) => {
    const current = now.find((c) => c.slug === built.slug);
    return canReadChapter(role, built) && (!current || canReadChapter(role, current));
  });
}

export function listDownloads(role: Role, now: Chapter[], dir: string = manualDir()): Download[] {
  return Object.entries(readManifest(dir).books).flatMap(([file, book]) => {
    if (!mayDownload(role, file, book, now)) return [];
    const formats = book.formats.filter((f) => fs.existsSync(path.join(dir, `${file}.${f}`)));
    return formats.length ? [{ file, subtitle: book.subtitle, builtOn: book.builtOn, version: book.version, formats }] : [];
  });
}

export function readDownload(role: Role, name: string, now: Chapter[], dir: string = manualDir()): { ok: true; bytes: Buffer; mime: string; fileName: string } | { ok: false; status: 403 | 404 } {
  const missing = { ok: false, status: 404 } as const;
  const m = name.match(/^(.+)\.(pdf|docx)$/);
  if (!m || !BOOK_NAME.test(m[1])) return missing;
  const [, file, format] = m as unknown as [string, string, ManualFormat];
  const books = readManifest(dir).books;
  if (!Object.hasOwn(books, file) || !books[file].formats.includes(format)) return missing;
  if (!mayDownload(role, file, books[file], now)) return { ok: false, status: 403 };
  const full = path.join(dir, `${file}.${format}`);
  if (!fs.existsSync(full)) return missing;
  return { ok: true, bytes: fs.readFileSync(full), mime: MIME[format], fileName: `${file}.${format}` };
}
