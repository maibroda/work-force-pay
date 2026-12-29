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
 *   status: draft               (draft, under_review, approved or published; "reviewed" is the older word for approved)
 *   version: 1.0                (required when approved or published)
 *   reviewedBy: Name            (required when approved or published: who approved it)
 *   reviewedOn: 2026-12-20      (required when approved or published, YYYY-MM-DD)
 *   history: 2026-12-20 | 1.0 | approved | Name      (one line for each change of status, oldest first)
 *   ---
 *
 * A chapter is shown as approved only when it says so AND names who and when; anything else is shown as draft or under review (the founder's answer 3). An approved or published chapter
 * must also carry the history line of the approval of its version. The slug is the file name without its number prefix and extension ("10-getting-started.md" is "getting-started").
 */
export type ChapterAudience = Audience | "all";
export const HISTORY_STATUSES = ["draft", "under_review", "approved", "published"] as const;
export type ChapterStatus = (typeof HISTORY_STATUSES)[number] | "reviewed";

export interface ChapterChange {
  on: string;
  version: string;
  status: (typeof HISTORY_STATUSES)[number];
  by: string;
}

export interface Chapter {
  slug: string;
  title: string;
  summary: string;
  audiences: ChapterAudience[];
  order: number;
  journey?: string;
  status: ChapterStatus;
  version?: string;
  history?: ChapterChange[];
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
const VERSION = /^\d+(\.\d+)*$/;
const APPROVED: readonly string[] = ["approved", "published", "reviewed"];

export function isReviewed(c: Pick<Chapter, "status" | "reviewedBy" | "reviewedOn">): boolean {
  return APPROVED.includes(c.status) && Boolean(c.reviewedBy) && Boolean(c.reviewedOn);
}

function readChange(value: string, fileName: string): ChapterChange {
  const [on, version, status, by, ...rest] = value.split("|").map((s) => s.trim());
  if (!DATE.test(on ?? "") || !VERSION.test(version ?? "") || !(HISTORY_STATUSES as readonly string[]).includes(status ?? "") || !by || rest.length)
    throw new ChapterError(fileName, `a history line reads "YYYY-MM-DD | version | status | name", not "${value}"`);
  return { on, version, status: status as ChapterChange["status"], by };
}

export function slugFromFile(fileName: string): string {
  return fileName.replace(/\.md$/, "").replace(/^\d+-/, "");
}

export function parseChapter(source: string, fileName: string): Chapter {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new ChapterError(fileName, "no header: a chapter starts with a block between two --- lines");
  const fields = new Map<string, string>();
  const changes: string[] = []; // "history" is the one name that repeats
  for (const line of m[1].split("\n")) {
    if (!line.trim()) continue;
    const i = line.indexOf(":");
    if (i < 1) throw new ChapterError(fileName, `header line without a name and a colon: "${line}"`);
    const name = line.slice(0, i).trim();
    if (name === "history") changes.push(line.slice(i + 1).trim());
    else fields.set(name, line.slice(i + 1).trim());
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
  if (status !== "reviewed" && !(HISTORY_STATUSES as readonly string[]).includes(status))
    throw new ChapterError(fileName, `status must be draft, under_review, approved or published, not "${status}"`);
  const version = fields.get("version");
  if (version && !VERSION.test(version)) throw new ChapterError(fileName, `version must be numbers separated by points, such as 1.0, not "${version}"`);
  const history = changes.map((c) => readChange(c, fileName));
  const reviewedBy = fields.get("reviewedBy");
  const reviewedOn = fields.get("reviewedOn");
  if (APPROVED.includes(status)) {
    if (!reviewedBy) throw new ChapterError(fileName, `a ${status} chapter needs reviewedBy`);
    if (!reviewedOn || !DATE.test(reviewedOn)) throw new ChapterError(fileName, `a ${status} chapter needs reviewedOn as YYYY-MM-DD`);
    // "reviewed", the older word, has neither a version nor a history
    if (status !== "reviewed") {
      if (!version) throw new ChapterError(fileName, `an ${status} chapter needs a version`);
      if (!history.some((h) => h.status === "approved" && h.version === version))
        throw new ChapterError(fileName, `the history has no "approved" line for version ${version}`);
    }
  }

  return {
    slug,
    title: need("title"),
    summary: need("summary"),
    audiences: audiences as ChapterAudience[],
    order: Number(orderRaw),
    ...(fields.get("journey") ? { journey: fields.get("journey") } : {}),
    status: status as ChapterStatus,
    ...(version ? { version } : {}),
    ...(history.length ? { history } : {}),
    ...(reviewedBy ? { reviewedBy } : {}),
    ...(reviewedOn ? { reviewedOn } : {}),
    body: expandGenerated(m[2].trim(), fileName),
  };
}
