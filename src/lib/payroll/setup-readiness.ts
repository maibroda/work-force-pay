/**
 * Payroll setup readiness (Phase A of docs/plans/payroll-setup-phase-a.md). Pure: no database here.
 *
 * A payroll cannot start until four rule books cover the payroll's end date: PAYE tax, pension, payroll and employer cost. Each is effective-dated and versioned. This works out, for
 * one date, which of the four are in place and, for each that is not, why and where to fix it, in plain words. It mirrors the lookups in statutory.ts (an active PAYE rule; a start on
 * or before the date and no end, or an end on or after it) and changes no figure.
 */
import { fmtDate } from "../dates";

export type SetupKind = "TAX" | "PENSION" | "PAYROLL" | "EMPLOYER_COST";
export const SETUP_KINDS: readonly SetupKind[] = ["TAX", "PENSION", "PAYROLL", "EMPLOYER_COST"];

/** One version of a rule book. `active` only matters for PAYE rules (an inactive PAYE rule is never used). */
export type Span = { from: Date; to: Date | null; active?: boolean };
export type SetupState = "OK" | "MISSING" | "STARTS_LATER" | "ENDED" | "INACTIVE";
export type SetupItem = { kind: SetupKind; name: string; state: SetupState; text: string; href: string; where: string };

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

function itemFor(kind: SetupKind, all: readonly Span[], date: Date): SetupItem {
  const base = { kind, name: NAMES[kind], ...WHERE[kind] };
  // a PAYE rule that is switched off is never used by the payroll
  const spans = kind === "TAX" ? all.filter((s) => s.active !== false) : all;
  if (spans.some((s) => covers(s, date))) return { ...base, state: "OK", text: `${NAMES[kind]}: in place on ${fmtDate(date)}.` };
  if (all.length === 0 && kind === "TAX")
    return { ...base, state: "MISSING", text: `${NAMES[kind]}: none has been set up for this company. ${WHERE[kind].where} can only add a new version of an existing PAYE rule, so the first one has to be loaded for you (copied from your bureau, or by support).` };
  if (all.length === 0)
    return { ...base, state: "MISSING", text: `${NAMES[kind]}: none has been set up for this company. Open ${WHERE[kind].where} and add one that starts on or before ${fmtDate(date)}.` };
  if (kind === "TAX" && spans.length === 0)
    return { ...base, state: "INACTIVE", text: `${NAMES[kind]}: every version is switched off, so none can be used. Open ${WHERE[kind].where} and make one active that covers ${fmtDate(date)}.` };
  const later = spans.filter((s) => day(s.from) > day(date));
  if (later.length) {
    const next = later.reduce((a, b) => (day(a.from) <= day(b.from) ? a : b));
    return { ...base, state: "STARTS_LATER", text: `${NAMES[kind]}: no version covers ${fmtDate(date)}; the next one starts on ${fmtDate(next.from)}. ${WHERE[kind].where} can only add a version after the latest one, so the start date of that next version has to be corrected: ask support to do it.` };
  }
  const last = spans.reduce((a, b) => ((a.to === null ? Infinity : day(a.to)) >= (b.to === null ? Infinity : day(b.to)) ? a : b));
  return { ...base, state: "ENDED", text: `${NAMES[kind]}: the last version ended on ${last.to ? fmtDate(last.to) : "an unknown date"}, before ${fmtDate(date)}. Open ${WHERE[kind].where} and add a new version.` };
}

/** The four rule books for one date, in a fixed order. */
export function setupItems(spans: Record<SetupKind, readonly Span[]>, date: Date): SetupItem[] {
  return SETUP_KINDS.map((k) => itemFor(k, spans[k] ?? [], date));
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
