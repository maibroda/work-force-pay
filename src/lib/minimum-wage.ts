import { createHash } from "node:crypto";
import { latestStarting } from "./dates";
import { MoneyError, sumKobo, toKobo, type Kobo } from "./money-exact";
import { normaliseState } from "./nigeria-states";
import { isIsoDate } from "./pay-rate";

/**
 * The statutory minimum wage as DATA (CLAUDE.md rule 3; docs/plans/minimum-wage-verified-gate.md, slice 1b-A). Pure: no database, no framework, and no figure in this file. The amount, its start date
 * and every other value come from a rule the bureau enters and HR and Finance sign; the founder's provisional 70,000 a month from 19 July 2024 is data in that rule, never code.
 *
 * What is here: what a rule looks like, what makes two copies of it the same (the fingerprint HR and Finance sign), whether it can be saved and whether it can be signed, which floor applies to a
 * person (by the SITE's state and the person's category), the pay that counts towards the floor, and exact-kobo comparison. Nothing here is called by payroll yet: the gate still asks for the
 * three older kinds only, until the founder says to switch the minimum wage on (slice 1b-C).
 */
export interface MinimumWageRuleInput {
  /** The rule's own version label, for example "2024.1". */
  version: string;
  /** The first day it applies, YYYY-MM-DD. */
  effectiveFrom: string;
  jurisdiction: string;
  /** The national monthly amount in naira (text, to the kobo). */
  monthlyAmount: string | number;
  /** A different monthly amount for a state, decided by the state of the SITE the person works at. */
  stateAmounts: ReadonlyArray<{ state: string; monthlyAmount: string | number }>;
  /** The pay component codes that count towards the floor. Empty means the whole gross counts. */
  countedComponents: readonly string[];
  /** The adviser's choice of components has been confirmed (an empty list is a choice too: the whole gross). The rule cannot be signed until this is true. */
  componentsConfirmed: boolean;
  /** The employee categories the rule covers. Empty means everyone. */
  categories: readonly string[];
  /** Free text: who is exempt and why. Part of what is verified. */
  exemptionsNote: string;
}

const NOTE_MAX = 500;
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const codeKey = (s: string) => tidy(s).toUpperCase();

/** The amount in whole kobo, or null when it is not a clean amount of naira and kobo above zero. */
function positiveKobo(value: unknown): Kobo | null {
  try {
    const k = toKobo(value);
    return k > 0 ? k : null;
  } catch (e) {
    if (e instanceof MoneyError) return null;
    throw e;
  }
}

/**
 * A fingerprint of everything that decides what the rule does, and nothing else. Typing 70000 or 70000.00, listing things in another order, spelling a state in lower case or putting extra
 * spaces in the note does not change it; changing the amount by one kobo, a date, a state amount, a component, a category, the confirmation or the note does.
 */
export function minimumWageFingerprint(r: MinimumWageRuleInput): string {
  const kobo = (v: unknown) => {
    const k = positiveKobo(v);
    return k === null ? `invalid:${String(v)}` : k;
  };
  const body = {
    version: tidy(r.version),
    from: r.effectiveFrom,
    jurisdiction: tidy(r.jurisdiction),
    amount: kobo(r.monthlyAmount),
    states: [...r.stateAmounts]
      .map((s) => [normaliseState(s.state) ?? `unrecognised:${tidy(s.state)}`, kobo(s.monthlyAmount)] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
    components: [...new Set(r.countedComponents.map(codeKey))].sort(),
    confirmed: r.componentsConfirmed,
    categories: [...new Set(r.categories.map(codeKey))].sort(),
    exemptions: tidy(r.exemptionsNote),
  };
  return createHash("sha256").update(JSON.stringify(["MINIMUM_WAGE", body])).digest("hex");
}

/** What is wrong with a rule that is being saved, in words for the person entering it. Empty means it is fine to save. */
export function checkMinimumWageRule(r: MinimumWageRuleInput): string[] {
  const problems: string[] = [];
  if (!tidy(r.version)) problems.push("Give the rule a version label.");
  if (!isIsoDate(r.effectiveFrom)) problems.push("The start date must be a real date (YYYY-MM-DD).");
  if (!tidy(r.jurisdiction)) problems.push("Name the jurisdiction the rule is for.");
  if (positiveKobo(r.monthlyAmount) === null) problems.push("The monthly amount must be above zero, in naira and whole kobo (at most two decimal places).");
  const seen = new Set<string>();
  for (const s of r.stateAmounts) {
    const state = normaliseState(s.state);
    if (!state) {
      problems.push(`"${tidy(s.state)}" is not one of the 36 states or FCT.`);
      continue;
    }
    if (seen.has(state)) problems.push(`${state} is listed more than once.`);
    seen.add(state);
    if (positiveKobo(s.monthlyAmount) === null) problems.push(`The amount for ${state} must be above zero, in naira and whole kobo.`);
  }
  const codes = new Set<string>();
  for (const c of r.countedComponents) {
    const key = codeKey(c);
    if (!key) problems.push("A pay component code is blank.");
    else if (codes.has(key)) problems.push(`The pay component ${key} is listed more than once.`);
    codes.add(key);
  }
  if (tidy(r.exemptionsNote).length > NOTE_MAX) problems.push(`The exemptions note is longer than ${NOTE_MAX} characters.`);
  return problems;
}

/** What stops a rule being signed by HR and Finance: anything that stops it being saved, and the adviser's choice of components not yet confirmed (the founder's answer of 2026-12-13). */
export function signingProblems(r: MinimumWageRuleInput): string[] {
  const problems = checkMinimumWageRule(r);
  if (!r.componentsConfirmed) problems.push("The pay components that count towards the minimum wage have not been confirmed. Confirm them (an empty list means the whole gross counts) before the rule is signed.");
  return problems;
}

export interface FloorResult {
  /** False when the rule does not cover this person's category. */
  applies: boolean;
  kobo: Kobo;
  source: "NATIONAL" | "STATE";
}

/**
 * The monthly floor for a person, in kobo: the state amount when the state of their SITE has one, else the national amount; and whether the rule covers their category at all. An unrecognised or missing
 * state falls back to the national amount. Assumes a rule that passes `checkMinimumWageRule`.
 */
export function floorFor(r: MinimumWageRuleInput, who: { state?: string | null; category?: string | null }): FloorResult {
  const national = toKobo(r.monthlyAmount);
  const covered = r.categories.length === 0 || (who.category ? r.categories.map(codeKey).includes(codeKey(who.category)) : false);
  const state = normaliseState(who.state ?? null);
  const override = state ? r.stateAmounts.find((s) => normaliseState(s.state) === state) : undefined;
  return override ? { applies: covered, kobo: toKobo(override.monthlyAmount), source: "STATE" } : { applies: covered, kobo: national, source: "NATIONAL" };
}

/** The pay that counts towards the floor: the whole gross when no components are listed, otherwise only the listed ones. Exact kobo. */
export function countedPayKobo(components: ReadonlyArray<{ code: string; kobo: Kobo }>, counted: readonly string[]): Kobo {
  if (counted.length === 0) return sumKobo(components.map((c) => c.kobo));
  const wanted = new Set(counted.map(codeKey));
  return sumKobo(components.filter((c) => wanted.has(codeKey(c.code))).map((c) => c.kobo));
}

/** Whether pay is below the floor: strictly, so pay exactly equal to the floor is not below it. */
export const isBelowFloor = (pay: Kobo, floor: Kobo): boolean => pay < floor;

/**
 * The version in force on a date (YYYY-MM-DD): the one that started latest on or before the day and has not ended before it. The last day counts. If two started the same day, the one entered last
 * (`enteredAt`, an ISO timestamp), then the higher id. Null when there is none.
 */
export function ruleInForceOn<T extends { effectiveFrom: string; effectiveTo: string | null; enteredAt?: string; id?: string }>(rules: readonly T[], date: string): T | null {
  const live = rules
    .filter((r) => r.effectiveFrom <= date && (r.effectiveTo === null || r.effectiveTo >= date))
    .map((r) => ({ r, effectiveFrom: new Date(`${r.effectiveFrom}T00:00:00Z`), createdAt: r.enteredAt ? new Date(r.enteredAt) : undefined, id: r.id }));
  return latestStarting(live)?.r ?? null;
}
