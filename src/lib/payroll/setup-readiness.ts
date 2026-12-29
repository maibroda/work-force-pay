/**
 * Payroll setup readiness (Phase A of docs/plans/payroll-setup-phase-a.md). Pure: no database here.
 *
 * A payroll cannot start until four rule books cover the payroll's end date: PAYE tax, pension, payroll and employer cost. Each is effective-dated and versioned. This works out, for
 * one date, which of the four are in place and, for each that is not, why and where to fix it, in plain words. It mirrors the lookups in statutory.ts (an active PAYE rule; a start on
 * or before the date and no end, or an end on or after it) and changes no figure.
 */
import { fmtDate, iso } from "../dates";

export type SetupKind = "TAX" | "PENSION" | "PAYROLL" | "EMPLOYER_COST";
export const SETUP_KINDS: readonly SetupKind[] = ["TAX", "PENSION", "PAYROLL", "EMPLOYER_COST"];

/** One version of a rule book. `active` only matters for PAYE rules (an inactive PAYE rule is never used). */
export type Span = { from: Date; to: Date | null; active?: boolean };
export type SetupState = "OK" | "MISSING" | "STARTS_LATER" | "ENDED" | "INACTIVE";
/** The exact days no version covers, from the first uncovered day to the day before the next version starts (null = no later version, so the new version simply follows the last one). */
export type Gap = { from: Date; to: Date | null };
export type SetupItem = { kind: SetupKind; name: string; state: SetupState; text: string; href: string; where: string; gap: Gap | null; fixHref: string };

const NAMES: Record<SetupKind, string> = { TAX: "PAYE tax rule", PENSION: "Pension rule", PAYROLL: "Payroll rule", EMPLOYER_COST: "Employer cost rule" };
const WHERE: Record<SetupKind, { href: string; where: string }> = {
  TAX: { href: "/settings/statutory", where: "Settings, Statutory rules" },
  PENSION: { href: "/settings/statutory", where: "Settings, Statutory rules" },
  PAYROLL: { href: "/settings/payroll-rules", where: "Settings, Payroll rules" },
  EMPLOYER_COST: { href: "/settings/employer-costs", where: "Settings, Employer cost rules" },
};

const day = (d: Date) => d.getTime();

/** Whether a version covers the date, exactly as the payroll's own lookups decide it. */
export function covers(s: Span, date: Date): boolean {
  return day(s.from) <= day(date) && (s.to === null || day(s.to) >= day(date));
}

const DAY = 86_400_000;
const plusDays = (d: Date, n: number) => new Date(day(d) + n * DAY);

/**
 * The exact uncovered stretch around a date: from the day after the previous version ended (or, with none, the `floor`: the first day that may still be changed) to the day before the next
 * version starts. Never earlier than `floor`. Null when a version covers the date.
 */
export function coverageGap(spans: readonly Span[], date: Date, floor: Date | null = null): Gap | null {
  if (spans.some((s) => covers(s, date))) return null;
  const before = spans.filter((s) => s.to !== null && day(s.to) < day(date));
  const after = spans.filter((s) => day(s.from) > day(date));
  let from = before.length ? plusDays(before.reduce((a, b) => (day(a.to!) >= day(b.to!) ? a : b)).to!, 1) : (floor ?? date);
  if (floor && day(from) < day(floor)) from = floor;
  const next = after.length ? after.reduce((a, b) => (day(a.from) <= day(b.from) ? a : b)) : null;
  return { from, to: next ? plusDays(next.from, -1) : null };
}

const range = (g: Gap) => (g.to ? `${fmtDate(g.from)} to ${fmtDate(g.to)}` : `${fmtDate(g.from)} onwards`);

function itemFor(kind: SetupKind, all: readonly Span[], date: Date, floor: Date | null): SetupItem {
  const base = { kind, name: NAMES[kind], ...WHERE[kind] };
  const SETUP_PAYE = "/settings/statutory/setup-paye";
  const fix = (gap: Gap | null) => (gap ? `${WHERE[kind].href}?start=${iso(gap.from)}${gap.to ? `&end=${iso(gap.to)}` : ""}` : WHERE[kind].href);
  // a PAYE rule that is switched off is never used by the payroll
  const spans = kind === "TAX" ? all.filter((s) => s.active !== false) : all;
  if (spans.some((s) => covers(s, date))) return { ...base, state: "OK", gap: null, fixHref: base.href, text: `${NAMES[kind]}: in place on ${fmtDate(date)}.` };
  const gap = coverageGap(spans, date, floor);
  if (all.length === 0 && kind === "TAX")
    return { ...base, state: "MISSING", gap, fixHref: SETUP_PAYE, text: `${NAMES[kind]}: none has been set up for this company. A bureau sets up its first one on ${WHERE[kind].where}, Set up PAYE; a bureau's client gets it when the bureau publishes it from its rule library.` };
  if (all.length === 0)
    return { ...base, state: "MISSING", gap, fixHref: fix(gap), text: `${NAMES[kind]}: none has been set up for this company. Open ${WHERE[kind].where} and add one that starts on or before ${fmtDate(date)}.` };
  if (kind === "TAX" && spans.length === 0)
    return { ...base, state: "INACTIVE", gap, fixHref: kind === "TAX" ? SETUP_PAYE : base.href, text: `${NAMES[kind]}: every version is switched off, so none can be used (a draft that has not been verified and published). Open ${WHERE[kind].where}, Set up PAYE, to see what it is waiting for.` };
  const later = spans.filter((s) => day(s.from) > day(date));
  if (later.length) {
    const next = later.reduce((a, b) => (day(a.from) <= day(b.from) ? a : b));
    return { ...base, state: "STARTS_LATER", gap, fixHref: fix(gap), text: `${NAMES[kind]}: no version covers ${range(gap!)}; the next one starts on ${fmtDate(next.from)}. Open ${WHERE[kind].where} to add a version for exactly those dates (its values start from the nearest version; check them before you save).` };
  }
  const last = spans.reduce((a, b) => ((a.to === null ? Infinity : day(a.to)) >= (b.to === null ? Infinity : day(b.to)) ? a : b));
  return { ...base, state: "ENDED", gap, fixHref: fix(gap), text: `${NAMES[kind]}: the last version ended on ${last.to ? fmtDate(last.to) : "an unknown date"}, before ${fmtDate(date)}. Open ${WHERE[kind].where} and add a new version starting ${fmtDate(gap!.from)}.` };
}

/** The four rule books for one date, in a fixed order. */
export function setupItems(spans: Record<SetupKind, readonly Span[]>, date: Date, floor: Date | null = null): SetupItem[] {
  return SETUP_KINDS.map((k) => itemFor(k, spans[k] ?? [], date, floor));
}

export const setupReady = (items: readonly SetupItem[]): boolean => items.every((i) => i.state === "OK");

/**
 * The refusal shown when a payroll cannot start: what happened, why, and what to do and where, for EVERY missing rule book at once (not only the first that fails).
 * Nothing when all four are in place.
 */
export function setupRefusal(items: readonly SetupItem[], periodName: string | null, date: Date): string | null {
  const bad = items.filter((i) => i.state !== "OK");
  if (!bad.length) return null;
  const what = periodName ? `Payroll for ${periodName}` : `A payroll ending ${fmtDate(date)}`;
  const n = bad.length;
  return `${what} cannot start: ${n === 1 ? "1 of the 4 rule books" : `${n} of the 4 rule books`} it needs ${n === 1 ? "is" : "are"} not in place on ${fmtDate(date)}, the last day of the period. ${bad.map((i) => i.text).join(" ")} Then run the payroll again.`;
}

/**
 * What the Payroll rules form shows for a company that has NO payroll rule yet. These are SUGGESTIONS typed into the form, never saved by themselves: a named person with the settings
 * permission reads them, changes what differs from their policy, and saves through the ordinary, audited screen. A policy figure with no neutral value (the default operative share, the
 * back-office charge, the overtime limit) is left BLANK so it has to be typed. The NHF rate is the same standard rate the form schema already uses.
 */
export type PayrollRuleFormValues = {
  prorationBasis: "CALENDAR_DAYS" | "FIXED_30";
  defaultOperativeSharePct: number | undefined;
  standardHoursPerDay: number | undefined;
  overtimeMultiplier: number | undefined;
  maxOvertimeHoursPerMonth: number | undefined;
  maxDeductionPctOfGross: number | undefined;
  backOfficeChargePct: number | undefined;
  nhfEmployeeRatePct: number | undefined;
  minTakeHomePctOfGross: number | undefined;
  hourlyMinMonthlyPay: number | undefined;
  hourlyLeavePct: number | undefined;
  hourlyLeaveBasis: "BASIC" | "ALL_PAY";
  hourlyAverageMonths: number | undefined;
  hourlyAverageBasis: "GROSS_EARNINGS" | "HOURS_AT_WEEKDAY_RATE";
  hourlyAverageWeekday: boolean;
  hourlyAverageWeekend: boolean;
  hourlyAverageHoliday: boolean;
  requirePayeState: boolean;
};

export function startingPayrollRule(nhfStandardRatePct: number): PayrollRuleFormValues {
  return {
    prorationBasis: "CALENDAR_DAYS",
    defaultOperativeSharePct: undefined,
    standardHoursPerDay: 8,
    overtimeMultiplier: 1.5,
    maxOvertimeHoursPerMonth: undefined,
    maxDeductionPctOfGross: 33.33,
    backOfficeChargePct: undefined,
    nhfEmployeeRatePct: nhfStandardRatePct,
    minTakeHomePctOfGross: 0,
    hourlyMinMonthlyPay: 0,
    hourlyLeavePct: 0,
    hourlyLeaveBasis: "BASIC",
    hourlyAverageMonths: 3,
    hourlyAverageBasis: "GROSS_EARNINGS",
    hourlyAverageWeekday: true,
    hourlyAverageWeekend: true,
    hourlyAverageHoliday: true,
    requirePayeState: false,
  };
}

/** A `?start=` value is used only when it is a plain calendar date. */
export function startParam(v: string | undefined): string | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const t = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== v ? undefined : v;
}

/** One existing version, named for a message. */
export type Labelled = { label: string; from: Date; to: Date | null };
export type FrozenPeriod = { name: string; start: Date; end: Date };

/**
 * Whether a version added to FILL A GAP (a start and an end date) fits: the end is not before the start; it overlaps no existing version (so no existing version is changed, and no later
 * rule is silently applied to dates another version already covers); and it reaches no period that is already approved or locked (a rule added now never applies to a payroll that has
 * been approved). Null when it fits, else one plain sentence.
 */
export function fillProblem(existing: readonly Labelled[], frozen: readonly FrozenPeriod[], from: Date, to: Date): string | null {
  if (day(to) < day(from)) return `The end date ${fmtDate(to)} is before the start date ${fmtDate(from)}.`;
  const clash = existing.find((e) => day(e.from) <= day(to) && (e.to === null || day(e.to) >= day(from)));
  if (clash)
    return `Those dates overlap ${clash.label} (${fmtDate(clash.from)} to ${clash.to ? fmtDate(clash.to) : "no end"}). A version added to fill a gap must fit entirely inside the dates no version covers; no existing version is changed.`;
  const locked = frozen.find((p) => day(p.start) <= day(to) && day(p.end) >= day(from));
  if (locked) return `Those dates include ${locked.name}, whose payroll is already approved or locked. A rule added now cannot apply to it: start the new version on ${fmtDate(plusDays(locked.end, 1))} or later.`;
  return null;
}

/**
 * A NEW version (or one the bureau publishes) starts on `from` and runs on: it may not reach a month whose payroll is already approved or locked, because the rules on file would then differ
 * from those the payroll used (docs/plans/unverified-rule-label.md, part 2; the founder's decision, 2026-12-29). Names the latest such month and the first date allowed.
 */
export function backdateProblem(frozen: readonly FrozenPeriod[], from: Date): string | null {
  const reached = frozen.filter((p) => day(p.end) >= day(from));
  if (!reached.length) return null;
  const latest = reached.reduce((a, b) => (day(a.end) >= day(b.end) ? a : b));
  return `That start date reaches ${latest.name}, whose payroll is already approved or locked. A rule added now cannot apply to it: start the new version on ${fmtDate(plusDays(latest.end, 1))} or later.`;
}

/** The version closest to a gap, to start the new version's values from: the one that ended just before it, else the one that starts just after it. Nothing else is chosen for you. */
export function nearestVersion<T extends { effectiveFrom: Date; effectiveTo: Date | null }>(items: readonly T[], start: Date): T | null {
  const before = items.filter((i) => i.effectiveTo !== null && day(i.effectiveTo) < day(start));
  if (before.length) return before.reduce((a, b) => (day(a.effectiveTo!) >= day(b.effectiveTo!) ? a : b));
  const after = items.filter((i) => day(i.effectiveFrom) > day(start));
  return after.length ? after.reduce((a, b) => (day(a.effectiveFrom) <= day(b.effectiveFrom) ? a : b)) : null;
}
