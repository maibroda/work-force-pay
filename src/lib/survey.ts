/**
 * Pure rules for engagement surveys. No database and no clock (dates are plain "YYYY-MM-DD" days), so every rule is tested exactly.
 *
 * The promise to employees is that an answer cannot be tied to a person. These rules carry most of it: nothing is shown below five answers; a group is shown only
 * with at least ten invited and five answers; a group that is hidden is combined with the others, and when exactly one would be hidden a second is hidden too, so a hidden
 * group cannot be worked out by subtraction. A group under ten may still take part: only its display is suppressed.
 */
import { createHash, randomInt } from "node:crypto";
import { monthsBetween } from "@/lib/career";
import { MIN_GROUP } from "@/lib/welfare";

export const MAX_QUESTIONS = 15;
export const QUESTION_TEXT_MAX = 200;
export const COMMENT_MAX = 500;
/** Answers needed before any result is shown (the same minimum as the welfare summary and training evaluation). */
export const MIN_RESPONSES = MIN_GROUP;
/** Invited employees a group needs before its results are shown on their own. */
export const MIN_INVITED_FOR_GROUP = 10;

export { SCALE_LABELS } from "@/lib/survey-scale";

// ───────────────────────────── Access codes ─────────────────────────────

// Crockford's base 32: no I, L, O or U, so a code read off a sheet cannot be mistyped for another character.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 12;

/** A random code of 12 characters (60 bits), shown in groups of four, for example "7K2M-9QDX-4HVB". */
export function generateCode(): string {
  let s = "";
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

/** A code read the same however it is typed: upper case, no spaces or hyphens, and O is 0 and I or L is 1. */
export function normaliseCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

/** Only this is stored: a code is high-entropy and single-use, so a plain hash is enough. */
export const hashCode = (normalised: string) => createHash("sha256").update(normalised).digest("hex");

// ───────────────────────────── Results ─────────────────────────────

export type Distribution = Record<1 | 2 | 3 | 4 | 5, number>;

export function distribution(values: number[]): Distribution {
  const d: Distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const v of values) if (v >= 1 && v <= 5) d[v as 1 | 2 | 3 | 4 | 5]++;
  return d;
}

export interface ScaleSummary {
  shown: boolean;
  /** null while hidden (fewer than the minimum), 0 when there are no answers at all. */
  count: number | null;
  average: number | null;
  distribution: Distribution | null;
}

/** The result of a question without picking a person out: below five answers nothing is shown. The average is to one decimal, rounding half up. */
export function summarise(values: number[]): ScaleSummary {
  const n = values.length;
  if (n === 0) return { shown: false, count: 0, average: null, distribution: null };
  if (n < MIN_RESPONSES) return { shown: false, count: null, average: null, distribution: null };
  const sum = values.reduce((a, b) => a + b, 0);
  return { shown: true, count: n, average: Math.floor((sum * 20 + n) / (2 * n)) / 10, distribution: distribution(values) };
}

// ───────────────────────────── The 0 to 10 eNPS question (HR analytics A2) ─────────────────────────────

export const NPS_MIN = 0;
export const NPS_MAX = 10;
export type NpsClass = "PROMOTER" | "PASSIVE" | "DETRACTOR";

/** The founder's definition (2026-12-03): 9 or 10 promoters, 7 or 8 passives, 0 to 6 detractors. */
export const npsClass = (v: number): NpsClass => (v >= 9 ? "PROMOTER" : v >= 7 ? "PASSIVE" : "DETRACTOR");

export interface NpsSummary {
  shown: boolean;
  /** null while hidden (fewer than the minimum), 0 when there are no answers at all. */
  count: number | null;
  promoters: number | null;
  passives: number | null;
  detractors: number | null;
  /** Each share to one decimal, rounded half up. */
  promoterPct: number | null;
  passivePct: number | null;
  detractorPct: number | null;
  /** % promoters minus % detractors, a whole number from -100 to +100, rounded half up (towards the higher number) from the exact counts. */
  enps: number | null;
  /** How many answered each score, 0 to 10. */
  distribution: Record<number, number> | null;
}

const hiddenNps = (count: number | null): NpsSummary => ({ shown: false, count, promoters: null, passives: null, detractors: null, promoterPct: null, passivePct: null, detractorPct: null, enps: null, distribution: null });

/** The eNPS of a set of 0 to 10 answers. Below five answers nothing is shown (the same minimum as every survey result). Counts are exact whole numbers; no floating point is used for the figures. */
export function npsSummarise(values: number[]): NpsSummary {
  const valid = values.filter((v) => Number.isInteger(v) && v >= NPS_MIN && v <= NPS_MAX);
  const n = valid.length;
  if (n === 0) return hiddenNps(0);
  if (n < MIN_RESPONSES) return hiddenNps(null);
  const distribution: Record<number, number> = {};
  for (let i = NPS_MIN; i <= NPS_MAX; i++) distribution[i] = 0;
  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  for (const v of valid) {
    distribution[v]++;
    const c = npsClass(v);
    if (c === "PROMOTER") promoters++;
    else if (c === "PASSIVE") passives++;
    else detractors++;
  }
  const pctOf = (k: number) => Math.floor((k * 2000 + n) / (2 * n)) / 10;
  return {
    shown: true,
    count: n,
    promoters,
    passives,
    detractors,
    promoterPct: pctOf(promoters),
    passivePct: pctOf(passives),
    detractorPct: pctOf(detractors),
    enps: Math.floor((200 * (promoters - detractors) + n) / (2 * n)),
    distribution,
  };
}

// ───────────────────────────── What the results are broken down by ─────────────────────────────

/** ONE per survey, never two: showing two views of the same people together lets a reader subtract one from the other and recover a hidden group (measured 2026-11-17). */
export const BREAKDOWNS = ["ROLE", "DEPARTMENT", "STATE", "SITE"] as const;
export type BreakdownKey = (typeof BREAKDOWNS)[number];
export const BREAKDOWN_LABELS: Record<BreakdownKey, string> = { ROLE: "Role", DEPARTMENT: "Department", STATE: "State of residence", SITE: "Deployed client site" };

export interface GroupCount {
  key: string;
  label: string;
  /** Employees invited in this group. */
  invited: number;
  /** Answers (or participants) in this group. */
  answers: number;
}

const eligible = (invited: number, answers: number) => invited >= MIN_INVITED_FOR_GROUP && answers >= MIN_RESPONSES;

/**
 * Which groups may be shown on their own. A group needs at least ten invited and five answers. The rest are combined into one "other" row, shown only if the combined row
 * is itself large enough. The combined row is also what the whole survey has left once the shown groups are taken away, so a shown group next to a combined row that is NOT
 * large enough would let that row be worked out by subtraction (the whole survey's figures minus the shown group's). When that would happen, the smallest group that could be
 * shown is combined with the hidden ones too. That group is large enough by itself, so the combined row then is as well, and one such group is always enough. (Until 2026-11-16
 * this was done only when exactly one group was hidden, which left two or more small groups exposed; the founder approved the fix that day.)
 */
export function breakdown(groups: GroupCount[]): { shown: GroupCount[]; other: { invited: number; answers: number; shown: boolean } | null } {
  let shown = groups.filter((g) => eligible(g.invited, g.answers));
  let hidden = groups.filter((g) => !eligible(g.invited, g.answers));
  if (hidden.length >= 1 && shown.length >= 1) {
    const remainder = { invited: hidden.reduce((a, g) => a + g.invited, 0), answers: hidden.reduce((a, g) => a + g.answers, 0) };
    if (!eligible(remainder.invited, remainder.answers)) {
      const smallest = shown.reduce((a, b) => (b.answers < a.answers ? b : a));
      shown = shown.filter((g) => g !== smallest);
      hidden = [...hidden, smallest];
    }
  }
  if (!hidden.length) return { shown, other: null };
  const invited = hidden.reduce((a, g) => a + g.invited, 0);
  const answers = hidden.reduce((a, g) => a + g.answers, 0);
  return { shown, other: { invited, answers, shown: eligible(invited, answers) } };
}

// ───────────────────────────── The life of a survey ─────────────────────────────

export type SurveyStatusLike = "DRAFT" | "OPEN" | "CLOSED";
export type SurveyState = "DRAFT" | "SCHEDULED" | "OPEN" | "CLOSED";

/** Draft until opened; Scheduled before its first day; Open through its closing day; Closed once closed or past its closing day. */
export function surveyState(status: SurveyStatusLike, opensOn: string, closesOn: string, today: string): SurveyState {
  if (status === "DRAFT") return "DRAFT";
  if (status === "CLOSED") return "CLOSED";
  if (today < opensOn) return "SCHEDULED";
  return today > closesOn ? "CLOSED" : "OPEN";
}

/** Raw answers expire the stated number of months after the survey closed (0 = never deleted automatically). */
export function retentionDue(closedDay: string, today: string, months: number): boolean {
  return months > 0 && monthsBetween(closedDay, today) >= months;
}
