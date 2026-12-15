/**
 * The error log (docs/plans/error-log.md). Pure: decides WHAT may be remembered about a failed action. It remembers the kind of problem, its code and fixed title, where it came from and a one-way
 * fingerprint of the wording; it never remembers the message, because a message can carry a person's name, an employee number or an amount.
 */
import { createHash } from "node:crypto";
import type { Problem } from "./problem";

export const ERROR_KINDS = ["BUSINESS", "INPUT", "DUPLICATE", "PERMISSION", "UNEXPECTED"] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export interface ErrorEntry {
  kind: ErrorKind;
  code: string;
  title: string;
  source: string | null;
  permission: string | null;
  fingerprint: string;
  detail: string | null;
}

/** A short one-way hash of the wording with digits, quoted text and case removed, so the same wording groups together whoever and whatever it was about. */
export function fingerprintOf(message: string): string {
  const flat = message
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "?")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return createHash("sha256").update(flat).digest("hex").slice(0, 16);
}

const KIND_OF: Record<string, ErrorKind> = { INPUT_INVALID: "INPUT", ALREADY_EXISTS: "DUPLICATE", PERMISSION_DENIED: "PERMISSION", UNEXPECTED: "UNEXPECTED" };
const SAFE_WORD = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;

/** An unexpected fault keeps only its class name and, for a database error, its code, and only when each is a plain word. Never its message. */
function detailOf(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const name = SAFE_WORD.test(error.name) ? error.name : "Error";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9]{2,12}$/.test(code) ? `${name} ${code}` : name;
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,60}$/;
/**
 * The title that is stored comes from the CODE alone, never from the problem's own title: a classified problem's title can be built from the message (for example "Employee <name> not found"), so storing
 * it would store the message. A code that is not a plain upper-case identifier is stored as UNCLASSIFIED.
 */
function titleOf(code: string): string {
  if (code === "UNCLASSIFIED") return "An unclassified business rule refused this";
  if (code === "UNEXPECTED") return "An unexpected fault";
  const words = code.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function entryFor(input: { message: string; problem: Problem | null; source?: string | null; permission?: string | null; error?: unknown }): ErrorEntry {
  const p = input.problem;
  const code = p && SAFE_CODE.test(p.code) ? p.code : "UNCLASSIFIED";
  const kind: ErrorKind = KIND_OF[code] ?? "BUSINESS";
  return {
    kind,
    code,
    title: titleOf(code),
    source: input.source ?? null,
    permission: input.permission ?? null,
    fingerprint: fingerprintOf(input.message),
    detail: kind === "UNEXPECTED" ? detailOf(input.error) : null,
  };
}

export interface ErrorSummary {
  code: string;
  title: string;
  kind: string;
  source: string | null;
  total: number;
  people: number;
  lastSeenAt: Date;
}

/** For the page: the same problem from the same place, added up (each person counted once), the biggest first. */
export function summariseErrors(rows: Array<{ code: string; title: string; kind: string; source: string | null; count: number; userId: string; lastSeenAt: Date }>): ErrorSummary[] {
  const groups = new Map<string, ErrorSummary & { who: Set<string> }>();
  for (const r of rows) {
    const key = `${r.code}\u0000${r.source ?? ""}`;
    const g = groups.get(key) ?? { code: r.code, title: r.title, kind: r.kind, source: r.source, total: 0, people: 0, lastSeenAt: r.lastSeenAt, who: new Set<string>() };
    g.total += r.count;
    g.who.add(r.userId);
    if (r.lastSeenAt > g.lastSeenAt) g.lastSeenAt = r.lastSeenAt;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ who, ...g }) => ({ ...g, people: who.size }))
    .sort((a, b) => b.total - a.total || a.code.localeCompare(b.code) || (a.source ?? "").localeCompare(b.source ?? ""));
}
