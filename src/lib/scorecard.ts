/**
 * HR analytics, PIECE A7: the one-page scorecard, the alert rule and the rules for following an alert up. No database here.
 *
 * The scorecard shows ten headline figures, one or two from each area, each with the previous month, the target (where the figure can have one) and
 * whether it meets it. Nothing is worked out again: every number is read from the page that owns it, and every name, unit and "better when" direction
 * comes from that area's own registry, so the scorecard can never disagree with the page behind it.
 */
import { METRIC_REGISTRY, compareValues, type BetterWhen, type ChangeStatus } from "@/lib/hr-metrics";
import { RECRUITMENT_REGISTRY, targetStatus, type TargetStatus } from "@/lib/recruitment-metrics";
import { PRODUCTIVITY_REGISTRY } from "@/lib/productivity-metrics";
import { HR_INVESTMENT_REGISTRY } from "@/lib/hr-investment";

export const SCORECARD_IDS = ["headcount", "turnover", "workforce-cost", "revenue", "time-to-fill", "cost-per-hire", "absenteeism-rate", "post-coverage", "hr-investment-share", "engagement"] as const;
export type ScorecardId = (typeof SCORECARD_IDS)[number];
export type ScorecardUnit = "count" | "percent" | "naira" | "days" | "score";

export interface ScorecardDefinition {
  id: ScorecardId;
  area: string;
  name: string;
  unit: ScorecardUnit;
  betterWhen: BetterWhen;
  /** Whether a target can be set for it (the same figures as the target screen: not headcount, cost, the investment share or engagement). */
  targetable: boolean;
  /** The page that owns the figure and where its definition is written. */
  source: string;
}

const owned = (reg: { name: string; unit: string; betterWhen: BetterWhen }) => ({ name: reg.name, unit: reg.unit as ScorecardUnit, betterWhen: reg.betterWhen });

export const SCORECARD_DEFINITIONS: ScorecardDefinition[] = [
  { id: "headcount", area: "People", ...owned(METRIC_REGISTRY.headcount), targetable: false, source: "Executive dashboard (Analytics > Executive dashboard)" },
  { id: "turnover", area: "People", ...owned(METRIC_REGISTRY.turnover), targetable: false, source: "Executive dashboard (Analytics > Executive dashboard)" },
  { id: "workforce-cost", area: "Cost and revenue", ...owned(METRIC_REGISTRY["workforce-cost"]), targetable: false, source: "Executive dashboard (Analytics > Executive dashboard)" },
  { id: "revenue", area: "Cost and revenue", ...owned(METRIC_REGISTRY.revenue), targetable: false, source: "Executive dashboard (Analytics > Executive dashboard)" },
  { id: "time-to-fill", area: "Recruitment", ...owned(RECRUITMENT_REGISTRY["time-to-fill"]), targetable: true, source: "Recruitment analytics (Analytics > Recruitment)" },
  { id: "cost-per-hire", area: "Recruitment", ...owned(RECRUITMENT_REGISTRY["cost-per-hire"]), targetable: true, source: "Recruitment analytics (Analytics > Recruitment)" },
  { id: "absenteeism-rate", area: "Productivity", ...owned(PRODUCTIVITY_REGISTRY["absenteeism-rate"]), targetable: true, source: "Productivity (Analytics > Productivity)" },
  { id: "post-coverage", area: "Productivity", ...owned(PRODUCTIVITY_REGISTRY["post-coverage"]), targetable: true, source: "Productivity (Analytics > Productivity)" },
  { id: "hr-investment-share", area: "HR investment", ...owned(HR_INVESTMENT_REGISTRY["hr-investment-share"]), targetable: false, source: "Workforce cost and HR investment (Analytics > Workforce cost and HR investment)" },
  { id: "engagement", area: "Engagement", name: "Employee engagement (eNPS)", unit: "score", betterWhen: "higher", targetable: false, source: "Employee survey results (the survey that closed in the month, company-wide, shown once five people have answered)" },
];

// ─────────────────────────────── one row ───────────────────────────────

export interface ScorecardRow {
  id: ScorecardId;
  area: string;
  name: string;
  unit: ScorecardUnit;
  betterWhen: BetterWhen;
  value: number | null;
  previous: number | null;
  target: number | null;
  targetStatus: TargetStatus;
  change: ChangeStatus;
  notAvailable: string | null;
  /** True when the viewer may not read this figure (survey results are for survey readers). No number is carried. */
  restricted: boolean;
}

export const RESTRICTED_NOTE = "Survey results are shown only to people who may read surveys.";
const NO_FIGURE = "No figure for this month.";

export function scorecardRow(d: ScorecardDefinition, input: { value: number | null; previous: number | null; target?: number | null; notAvailable?: string | null; restricted?: boolean }): ScorecardRow {
  if (input.restricted) {
    return { id: d.id, area: d.area, name: d.name, unit: d.unit, betterWhen: d.betterWhen, value: null, previous: null, target: null, targetStatus: "NO_TARGET", change: "UNKNOWN", notAvailable: RESTRICTED_NOTE, restricted: true };
  }
  const target = d.targetable ? (input.target ?? null) : null;
  return {
    id: d.id,
    area: d.area,
    name: d.name,
    unit: d.unit,
    betterWhen: d.betterWhen,
    value: input.value,
    previous: input.previous,
    target,
    targetStatus: targetStatus(input.value, target, d.betterWhen),
    change: compareValues(input.value, input.previous, d.betterWhen).status,
    notAvailable: input.value === null ? (input.notAvailable ?? NO_FIGURE) : null,
    restricted: false,
  };
}

// ─────────────────────────────── writing a figure ───────────────────────────────

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** A figure as text. Naira print as "NGN" so a PDF's standard font can show them. The numbers are already rounded by the page that owns them; this only formats. */
export function figureText(unit: ScorecardUnit, v: number | null): string {
  if (v === null) return "-";
  switch (unit) {
    case "count":
      return group(String(Math.round(v)));
    case "percent":
      return `${v.toFixed(1)}%`;
    case "days":
      return v.toFixed(1);
    case "score": {
      const n = Math.round(v);
      return n > 0 ? `+${n}` : String(n);
    }
    case "naira": {
      const neg = v < 0;
      const [whole, kobo] = Math.abs(v).toFixed(2).split(".");
      return `${neg ? "-" : ""}NGN ${group(whole)}.${kobo}`;
    }
  }
}

export function rowStatusText(r: Pick<ScorecardRow, "value" | "targetStatus">): string {
  if (r.value === null) return "No figure";
  if (r.targetStatus === "MEETS") return "Meets target";
  if (r.targetStatus === "MISSES") return "Misses target";
  return "No target";
}

// ─────────────────────────────── the alert rule ───────────────────────────────

export interface AlertCandidate {
  metricId: ScorecardId;
  name: string;
  unit: ScorecardUnit;
  betterWhen: BetterWhen;
  value: number;
  target: number;
}

/** One alert for each figure that misses its target. A figure with no target, no figure, or no "better" direction is never alerted on. */
export function alertCandidates(rows: readonly ScorecardRow[]): AlertCandidate[] {
  return rows.flatMap((r) => (!r.restricted && r.targetStatus === "MISSES" && r.value !== null && r.target !== null ? [{ metricId: r.id, name: r.name, unit: r.unit, betterWhen: r.betterWhen, value: r.value, target: r.target }] : []));
}

export const ALERT_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "DISMISSED"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", RESOLVED: "Resolved", DISMISSED: "Dismissed" };
export const ALERT_NOTE_MAX = 300;

/** An open or in-progress alert can move to any other status; a resolved or dismissed one can only be reopened. */
export function alertTransitionAllowed(from: AlertStatus, to: AlertStatus): boolean {
  if (from === to) return false;
  if (from === "RESOLVED" || from === "DISMISSED") return to === "OPEN";
  return true;
}

/** Closing an alert, either way, needs a note saying why. */
export const noteRequired = (to: AlertStatus): boolean => to === "RESOLVED" || to === "DISMISSED";

export const alertOverdue = (status: AlertStatus, dueOn: string | null, today: string): boolean => (status === "OPEN" || status === "IN_PROGRESS") && dueOn !== null && dueOn < today;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface AlertEmailInput {
  orgName: string;
  month: string;
  alerts: ReadonlyArray<{ metricId: string; name: string; unit: ScorecardUnit; value: number; target: number }>;
  appUrl: string;
}

/** The monthly email. It names each figure, its value and its target. It never names a person: the figures are company-wide. */
export function renderAlertEmail(i: AlertEmailInput): { subject: string; text: string; html: string } {
  const n = i.alerts.length;
  const base = i.appUrl.replace(/\/$/, "");
  const link = `${base}/analytics/alerts?month=${i.month}`;
  const subject = `${i.orgName}: ${n} HR ${n === 1 ? "figure missed its" : "figures missed their"} target in ${i.month}`;
  const line = (a: AlertEmailInput["alerts"][number]) => `${a.name}: ${figureText(a.unit, a.value)} against a target of ${figureText(a.unit, a.target)}`;
  const text = [`HR figures that missed their target in ${i.month} (${i.orgName})`, "", ...i.alerts.map((a) => `  - ${line(a)}`), "", "The figures are company-wide; no person is named.", `Open the alerts to give each an owner and a due day: ${link}`].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:640px"><h2 style="margin:0 0 4px">HR figures that missed their target</h2><p style="color:#555;margin:0 0 16px">${esc(i.orgName)} - ${esc(i.month)}</p><ul style="margin:0;padding-left:18px">${i.alerts
    .map((a) => `<li style="margin:3px 0">${esc(line(a))}</li>`)
    .join("")}</ul><p style="color:#555">The figures are company-wide; no person is named.</p><p><a href="${esc(link)}">Open the alerts</a></p></div>`;
  return { subject, text, html };
}

// ─────────────────────────────── a frozen month ───────────────────────────────

export const SNAPSHOT_VERSION = 1;
export interface ScorecardSnapshot {
  version: number;
  month: string;
  rows: ScorecardRow[];
}

export const serialiseSnapshot = (month: string, rows: readonly ScorecardRow[]): ScorecardSnapshot => ({ version: SNAPSHOT_VERSION, month, rows: rows.map((r) => ({ ...r })) });

const numOrNull = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
const TARGET_STATUSES = ["MEETS", "MISSES", "NO_TARGET", "UNKNOWN"];
const CHANGES = ["BETTER", "WORSE", "UNCHANGED", "CHANGED", "UNKNOWN"];
const UNITS = ["count", "percent", "naira", "days", "score"];
const BETTER = ["higher", "lower", "neutral"];

/** The rows of a stored snapshot, or null when what is stored is not a snapshot this version understands. Never guesses. */
export function parseSnapshot(json: unknown): ScorecardRow[] | null {
  if (typeof json !== "object" || json === null) return null;
  const s = json as Record<string, unknown>;
  if (s.version !== SNAPSHOT_VERSION || typeof s.month !== "string" || !Array.isArray(s.rows)) return null;
  const rows: ScorecardRow[] = [];
  for (const raw of s.rows) {
    if (typeof raw !== "object" || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (!(SCORECARD_IDS as readonly string[]).includes(r.id as string)) return null;
    if (typeof r.area !== "string" || typeof r.name !== "string" || !UNITS.includes(r.unit as string) || !BETTER.includes(r.betterWhen as string)) return null;
    if (!numOrNull(r.value) || !numOrNull(r.previous) || !numOrNull(r.target)) return null;
    if (!TARGET_STATUSES.includes(r.targetStatus as string) || !CHANGES.includes(r.change as string)) return null;
    if (!(r.notAvailable === null || typeof r.notAvailable === "string") || typeof r.restricted !== "boolean") return null;
    rows.push({ id: r.id as ScorecardId, area: r.area, name: r.name, unit: r.unit as ScorecardUnit, betterWhen: r.betterWhen as BetterWhen, value: r.value as number | null, previous: r.previous as number | null, target: r.target as number | null, targetStatus: r.targetStatus as TargetStatus, change: r.change as ChangeStatus, notAvailable: r.notAvailable as string | null, restricted: r.restricted });
  }
  return rows;
}

// ─────────────────────────────── the download table ───────────────────────────────

export const SCORECARD_COLUMNS: Array<{ key: string; label: string; num?: boolean }> = [
  { key: "area", label: "Area" },
  { key: "figure", label: "Figure" },
  { key: "unit", label: "Unit" },
  { key: "value", label: "This month", num: true },
  { key: "previous", label: "Previous month", num: true },
  { key: "target", label: "Target", num: true },
  { key: "status", label: "Status" },
  { key: "basis", label: "Basis" },
];

/** One table row per figure for the Excel and CSV downloads: numbers stay numbers; "Basis" says whether the month is frozen or live. */
export function scorecardTableRows(rows: readonly ScorecardRow[], frozen: boolean): Array<{ area: string; figure: string; unit: string; value: number | null; previous: number | null; target: number | null; status: string; basis: string }> {
  return rows.map((r) => ({ area: r.area, figure: r.name, unit: r.unit, value: r.value, previous: r.previous, target: r.target, status: r.restricted ? "Restricted" : rowStatusText(r), basis: frozen ? "Frozen" : "Live" }));
}

// ─────────────────────────────── a page's cards as a download ───────────────────────────────

/** What every analytics page's card has in common: enough for the Excel and CSV download of that page. */
export interface CardLike {
  name: string;
  unit: string;
  value: number | null;
  previous: number | null;
  status: string;
  target?: number | null;
  targetStatus?: string;
  notAvailable: string | null;
}

export const CARD_COLUMNS: Array<{ key: string; label: string; num?: boolean }> = [
  { key: "figure", label: "Figure" },
  { key: "unit", label: "Unit" },
  { key: "value", label: "This month", num: true },
  { key: "previous", label: "Previous month", num: true },
  { key: "change", label: "Against the previous month" },
  { key: "target", label: "Target", num: true },
  { key: "status", label: "Against the target" },
  { key: "note", label: "Note" },
];

const CHANGE_WORDS: Record<string, string> = { BETTER: "Better than the previous month", WORSE: "Worse than the previous month", UNCHANGED: "Unchanged", CHANGED: "Changed", UNKNOWN: "No comparison" };

export function cardTableRows(cards: readonly CardLike[]): Array<{ figure: string; unit: string; value: number | null; previous: number | null; change: string; target: number | null; status: string; note: string }> {
  return cards.map((c) => ({
    figure: c.name,
    unit: c.unit,
    value: c.value,
    previous: c.previous,
    change: CHANGE_WORDS[c.status] ?? "No comparison",
    target: c.target ?? null,
    status: rowStatusText({ value: c.value, targetStatus: (c.targetStatus as TargetStatus | undefined) ?? "NO_TARGET" }),
    note: c.notAvailable ?? "",
  }));
}
