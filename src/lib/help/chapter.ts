import { AUDIENCES, type Audience } from "./audiences";
import { expandGenerated } from "./generated";

/**
 * One chapter of the manual: a Markdown file with a short header (plan docs/plans/user-manual.md, section 4). Pure: no file or database access, so it is tested on its own.
 *
 *   ---
 *   title: Getting started
 *   summary: One sentence for the list.
 *   audiences: [all]            (or [payroll_officer, payroll_checker], from src/lib/help/audiences.ts)
 *   order: 10
 *   journey: payroll            (optional)
 *   status: draft               (draft or reviewed)
 *   reviewedBy: Name            (required when reviewed)
 *   reviewedOn: 2026-12-20      (required when reviewed, YYYY-MM-DD)
 *   ---
 *
 * A chapter is shown as reviewed only when it says so AND names who and when; anything else is "Draft, not yet reviewed" (the founder's answer 3). The slug is the file name without
 * its number prefix and extension ("10-getting-started.md" is "getting-started").
 */
export type ChapterAudience = Audience | "all";
export type ChapterStatus = "draft" | "reviewed";

export interface Chapter {
  slug: string;
  title: string;
  summary: string;
  audiences: ChapterAudience[];
  order: number;
  journey?: string;
  status: ChapterStatus;
  reviewedBy?: string;
  reviewedOn?: string;
  body: string;
}

export class ChapterError extends Error {
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = "ChapterError";
  }
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isReviewed(c: Pick<Chapter, "status" | "reviewedBy" | "reviewedOn">): boolean {
  return c.status === "reviewed" && Boolean(c.reviewedBy) && Boolean(c.reviewedOn);
}

export function slugFromFile(fileName: string): string {
  return fileName.replace(/\.md$/, "").replace(/^\d+-/, "");
}

export function parseChapter(source: string, fileName: string): Chapter {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new ChapterError(fileName, "no header: a chapter starts with a block between two --- lines");
  const fields = new Map<string, string>();
  for (const line of m[1].split("\n")) {
    if (!line.trim()) continue;
    const i = line.indexOf(":");
    if (i < 1) throw new ChapterError(fileName, `header line without a name and a colon: "${line}"`);
    fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  const need = (k: string): string => {
    const v = fields.get(k);
    if (!v) throw new ChapterError(fileName, `the header needs ${k}`);
    return v;
  };
  const slug = slugFromFile(fileName);
  if (!SLUG.test(slug)) throw new ChapterError(fileName, `the file name gives the slug "${slug}": use lower-case words joined by hyphens`);

  const audRaw = need("audiences");
  const list = audRaw.match(/^\[(.*)\]$/);
  if (!list) throw new ChapterError(fileName, "audiences must be a list in square brackets, e.g. [payroll_officer, approver] or [all]");
  const audiences = list[1].split(",").map((s) => s.trim()).filter(Boolean);
  if (!audiences.length) throw new ChapterError(fileName, "audiences is empty");
  for (const a of audiences) if (a !== "all" && !(AUDIENCES as readonly string[]).includes(a)) throw new ChapterError(fileName, `unknown audience "${a}"`);

  const orderRaw = need("order");
  if (!/^\d+$/.test(orderRaw)) throw new ChapterError(fileName, "order must be a whole number");

  const status = fields.get("status") ?? "draft";
  if (status !== "draft" && status !== "reviewed") throw new ChapterError(fileName, `status must be draft or reviewed, not "${status}"`);
  const reviewedBy = fields.get("reviewedBy");
  const reviewedOn = fields.get("reviewedOn");
  if (status === "reviewed") {
    if (!reviewedBy) throw new ChapterError(fileName, "a reviewed chapter needs reviewedBy");
    if (!reviewedOn || !DATE.test(reviewedOn)) throw new ChapterError(fileName, "a reviewed chapter needs reviewedOn as YYYY-MM-DD");
  }

  return {
    slug,
    title: need("title"),
    summary: need("summary"),
    audiences: audiences as ChapterAudience[],
    order: Number(orderRaw),
    ...(fields.get("journey") ? { journey: fields.get("journey") } : {}),
    status,
    ...(reviewedBy ? { reviewedBy } : {}),
    ...(reviewedOn ? { reviewedOn } : {}),
    body: expandGenerated(m[2].trim(), fileName),
  };
}
