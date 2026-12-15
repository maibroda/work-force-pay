import { koboToString, toKobo, MoneyError } from "./money-exact";
import { fmtDate } from "./dates";
import { naira } from "./money";
import { normaliseState } from "./nigeria-states";
import { isIsoDate } from "./pay-rate";
import { minimumWageFingerprint, signingProblems, type MinimumWageRuleInput } from "./minimum-wage";

/**
 * The statutory minimum wage on screen (bulk onboarding 3b, slice 1b-D2; docs/plans/minimum-wage-1b-d-screens.md). Pure: no database and no framework, so the form's reading and what the signers are shown can be
 * tested without a browser. There is no figure in this file: every amount is whatever the bureau typed and HR and Finance signed.
 *
 * Two jobs: (1) read what the bureau types into the entry form (state amounts one per line, lists with commas, a ticked box) into the rule the pure code checks, never guessing at what a line means; (2) build, from
 * a stored rule, exactly what HR and Finance read before they sign, so nobody signs a release with no figure on it.
 */

export const NATIONAL_JURISDICTION = "Federal Republic of Nigeria";
export const MINIMUM_WAGE_TITLE = "Statutory minimum wage (pay floor)";

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/** An amount as typed: a leading naira sign and correctly grouped thousands commas are removed; anything else is left exactly as typed for the rule check to refuse. */
function cleanAmount(raw: string): string {
  const t = raw.trim().replace(/^₦\s*/, "");
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, "") : t;
}

export interface StateAmountsRead {
  rows: Array<{ state: string; monthlyAmount: string }>;
  problems: string[];
}

/**
 * Reads "Lagos = 85000" lines (a colon works too). Blank lines are ignored. A line that cannot be read is reported with its line number and skipped, so the person can fix every one at once; nothing is guessed.
 * Whether a state exists, is listed twice, or an amount is above zero is the rule check's job and is reported there in words.
 */
export function parseStateAmounts(input: string | undefined): StateAmountsRead {
  const rows: StateAmountsRead["rows"] = [];
  const problems: string[] = [];
  (input ?? "").split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const m = /^([^=:]*)[=:](.*)$/.exec(line);
    const state = m ? tidy(m[1]) : "";
    const amount = m ? cleanAmount(m[2]) : "";
    if (!m || !state) return void problems.push(`Line ${i + 1} ("${tidy(line)}") needs a state, then = , then an amount, for example Lagos = 85000.`);
    if (!/^\d+(\.\d{1,2})?$/.test(amount)) return void problems.push(`Line ${i + 1} ("${tidy(line)}"): the amount must be in naira with at most two decimal places, for example 85000 or 85000.50.`);
    rows.push({ state, monthlyAmount: amount });
  });
  return { rows, problems };
}

/** A list typed with commas or one per line: trimmed, empties dropped, order kept. */
export function splitList(input: string | undefined): string[] {
  return (input ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const TICKED = new Set(["true", "on", "1", "yes"]);
const isTicked = (v: unknown) => v === true || (typeof v === "string" && TICKED.has(v.trim().toLowerCase()));

/**
 * The entry form's values as the rule the library takes. Only reading is done here: if a state line cannot be read there is NO rule (a half-read rule is never saved), and the problems are returned. The
 * confirmation box is false unless it is clearly ticked, so a rule is never signable by accident.
 */
export function minimumWageFormToInput(v: Record<string, unknown>): { input: MinimumWageRuleInput | null; problems: string[] } {
  const states = parseStateAmounts(text(v.stateAmounts));
  if (states.problems.length) return { input: null, problems: states.problems };
  return {
    input: {
      version: text(v.version).trim(),
      effectiveFrom: text(v.effectiveFrom).trim(),
      jurisdiction: text(v.jurisdiction).trim() || NATIONAL_JURISDICTION,
      monthlyAmount: cleanAmount(text(v.monthlyAmount)),
      stateAmounts: states.rows,
      countedComponents: splitList(text(v.countedComponents)),
      componentsConfirmed: isTicked(v.componentsConfirmed),
      categories: splitList(text(v.categories)),
      exemptionsNote: text(v.exemptionsNote).trim(),
    },
    problems: [],
  };
}

/** An amount for display: naira with kobo, or exactly as typed when it is not a clean amount (so a blank is never shown in its place). */
function showAmount(v: string | number): string {
  try {
    return `${naira(koboToString(toKobo(v)))} a month`;
  } catch (e) {
    if (e instanceof MoneyError) return `${String(v)} (not a valid amount)`;
    throw e;
  }
}

export interface MinimumWageDescription {
  title: string;
  lines: Array<{ label: string; value: string }>;
  states: Array<{ state: string; amount: string }>;
  /** Plain-words reasons the rule cannot be signed yet. Empty when it can. */
  notices: string[];
  signable: boolean;
}

/**
 * Everything HR and Finance sign, in words: version, start date, jurisdiction, the national amount, each state amount, the components that count (or the whole gross), whether the adviser confirmed them, the
 * categories, the exemptions note and the start of the fingerprint. The label is always the pay floor, never the PAYE low-earner exemption.
 */
export function describeMinimumWageRule(r: MinimumWageRuleInput): MinimumWageDescription {
  const problems = signingProblems(r);
  const lines: MinimumWageDescription["lines"] = [
    { label: "Version", value: tidy(r.version) || "—" },
    { label: "Applies from", value: isIsoDate(r.effectiveFrom) ? fmtDate(r.effectiveFrom) : `${r.effectiveFrom || "—"} (not a valid date)` },
    { label: "Jurisdiction", value: tidy(r.jurisdiction) || "—" },
    { label: "National amount", value: showAmount(r.monthlyAmount) },
    { label: "Pay components that count", value: r.countedComponents.length ? r.countedComponents.map((c) => tidy(c).toUpperCase()).join(", ") : "The whole gross (no component is listed)" },
    { label: "Components confirmed by the adviser", value: r.componentsConfirmed ? "Yes, confirmed" : "No, not confirmed yet" },
    { label: "Employee categories covered", value: r.categories.length ? r.categories.map((c) => tidy(c).toUpperCase()).join(", ") : "Everyone" },
    { label: "Who is exempt, and why", value: tidy(r.exemptionsNote) || "None recorded" },
    { label: "Fingerprint (first 16 characters)", value: minimumWageFingerprint(r).slice(0, 16) },
  ];
  const states = r.stateAmounts
    .map((s) => ({ state: normaliseState(s.state) ?? tidy(s.state), amount: showAmount(s.monthlyAmount) }))
    .sort((a, b) => a.state.localeCompare(b.state));
  const notices = problems.length ? ["This rule cannot be signed yet.", ...problems] : [];
  return { title: MINIMUM_WAGE_TITLE, lines, states, notices, signable: problems.length === 0 };
}
