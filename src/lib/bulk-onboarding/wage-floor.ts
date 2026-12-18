/**
 * Bulk onboarding 3b-3, the wage-floor warning (docs/plans/minimum-wage-onboarding-warning.md; the founder's six answers of 2026-12-17). Pure: no database, no framework, no figure.
 *
 * For one guard on the GUARDS sheet it works out the FULL-MONTH pay the guard would get (the contract rate for their client and grade times the operative share, or their personal gross when the
 * row has one) and compares it with the floor of the company's minimum wage rule for the state of their SITE. Pay strictly below the floor gives one WARNING. It only warns: nothing is posted, no
 * pay is changed and nothing is blocked. The floor, the state amounts, the categories and the exemptions note all come from the rule it is given (a statutory setting held as data, CLAUDE.md
 * rule 3); the floor itself is worked out by the shared functions in src/lib/minimum-wage.ts, the same ones the pay-run warning uses. All money is whole kobo.
 *
 * The date that decides the rule, the rate and the floor is the LATER of the deployment date and today (answer 1): a guard deployed in 2023 is paid under today's floor. A person already in the company
 * is skipped, because this workbook does not set their pay (answer 4). A rule that names the pay components that count is not checked here (answer 2): the import cannot split the pay without
 * building the salary structure, and the pay-run warning checks it at the first payroll.
 */
import { latestStarting } from "../dates";
import { floorFor, isBelowFloor, ruleInForceOn, type MinimumWageRuleInput } from "../minimum-wage";
import { mulPct, pctToRate, subKobo, type Kobo } from "../money-exact";
import { naira } from "../payroll/hourly-minimum";

export interface WageFloorRuleRow {
  effectiveFrom: string;
  effectiveTo: string | null;
  /** When the version was entered (an ISO timestamp) and its id: they decide between two versions that start the same day. Optional only for older stand-in data. */
  enteredAt?: string;
  id?: string;
  rule: MinimumWageRuleInput;
  /** Whether HR and Finance have signed exactly this rule. An unsigned rule still warns, and the sentence says so. */
  verified: boolean;
}

export interface WageFloorRateRow {
  clientCode: string;
  /** The job category's name, as the workbook's Grade column spells it. */
  gradeName: string;
  /** What the client pays per head per month. */
  agreedRate: Kobo;
  /** The operative share as text, already resolved (the rate's own share, else its contract's). */
  sharePct: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  /** When the rate was entered (an ISO timestamp) and its id: they decide between two rates that start on the same day, as in the pay run. Optional only for older stand-in data. */
  enteredAt?: string;
  id?: string;
}

export interface WageFloorData {
  /** Every minimum wage version the company holds. */
  rules: readonly WageFloorRuleRow[];
  /** The company's contract rates, one row per client and grade and period. */
  rates: readonly WageFloorRateRow[];
  /** A grade's name (lower case) to the category code the rule's category list uses. */
  categoryCodes: ReadonlyMap<string, string>;
  /** The state of each site the company already holds (site code in upper case). A new site's state comes from the workbook. */
  siteStates?: ReadonlyMap<string, string | null>;
}

export interface WageFloorGuard {
  clientCode: string;
  siteCode: string;
  /** The state of the guard's SITE (never the state they live in). */
  siteState: string | null;
  grade: string;
  status: string;
  /** YYYY-MM-DD. */
  deploymentDate: string;
  /** YYYY-MM-DD or empty. */
  exitDate: string;
  /** Today in Lagos, YYYY-MM-DD. */
  today: string;
  /** The staff number is already in the company: the row only updates that person. */
  existingPerson: boolean;
  /** The row's personal gross, in kobo, when it has a valid one. */
  grossOverride: Kobo | null;
}

export type WageFloorSkip = "EXISTING_PERSON" | "LEFT" | "NO_RULE" | "COMPONENTS" | "NO_RATE";
export type WageFloorResult = { kind: "WARNING"; message: string } | { kind: "PASSED" } | { kind: "SKIPPED"; reason: WageFloorSkip };

/** The operative share of an agreed rate, rounded half up to the kobo once: the same two steps the payroll's split makes (splitAgreedRate), proved equal by a test. */
export function operativePayKobo(agreed: Kobo, sharePct: string): Kobo {
  return mulPct(agreed, pctToRate(sharePct));
}

const pctText = (p: string) => (p.includes(".") ? p.replace(/0+$/, "").replace(/\.$/, "") : p);

export function wageFloorCheck(g: WageFloorGuard, data: WageFloorData): WageFloorResult {
  if (g.existingPerson) return { kind: "SKIPPED", reason: "EXISTING_PERSON" };
  const judged = g.deploymentDate > g.today ? g.deploymentDate : g.today;
  if (g.status.trim().toLowerCase() === "exited" || (g.exitDate !== "" && g.exitDate < judged)) return { kind: "SKIPPED", reason: "LEFT" };
  const row = ruleInForceOn(data.rules, judged);
  if (!row) return { kind: "SKIPPED", reason: "NO_RULE" };
  const rule = row.rule;
  const category = data.categoryCodes.get(g.grade.trim().toLowerCase()) ?? null;
  const floor = floorFor(rule, { state: g.siteState, category });
  if (!floor.applies) return { kind: "PASSED" }; // the rule does not cover this grade
  if (rule.countedComponents.length > 0) return { kind: "SKIPPED", reason: "COMPONENTS" };

  let pay: Kobo;
  let how: string;
  if (g.grossOverride !== null) {
    pay = g.grossOverride;
    how = "personal gross override";
  } else {
    const client = g.clientCode.trim().toUpperCase();
    const grade = g.grade.trim().toLowerCase();
    // the rate the pay run uses: the one that started latest; on the same start date the one entered last (src/lib/dates.ts, docs/plans/unordered-reads-fixes.md)
    const live = data.rates
      .filter((r) => r.clientCode.toUpperCase() === client && r.gradeName.trim().toLowerCase() === grade && r.effectiveFrom <= judged && (r.effectiveTo === null || r.effectiveTo >= judged))
      .map((r) => ({ r, effectiveFrom: new Date(`${r.effectiveFrom}T00:00:00Z`), createdAt: r.enteredAt ? new Date(r.enteredAt) : undefined, id: r.id }));
    const rate = latestStarting(live)?.r;
    if (!rate) return { kind: "SKIPPED", reason: "NO_RATE" };
    pay = operativePayKobo(rate.agreedRate, rate.sharePct);
    how = `contract rate NGN ${naira(rate.agreedRate)} x ${pctText(rate.sharePct)}%`;
  }
  if (!isBelowFloor(pay, floor.kobo)) return { kind: "PASSED" };

  const short = subKobo(floor.kobo, pay);
  const where = floor.source === "STATE" && g.siteState ? ` in ${g.siteState}` : "";
  const note = rule.exemptionsNote.trim() ? ` The rule's exemptions: ${rule.exemptionsNote.trim()}` : "";
  const caveat = row.verified ? "" : " This figure has not been verified.";
  return {
    kind: "WARNING",
    message: `This guard (client ${g.clientCode}, grade ${g.grade}, site ${g.siteCode}) would be paid NGN ${naira(pay)} for a full month (${how}), which is NGN ${naira(short)} below the statutory minimum wage of NGN ${naira(floor.kobo)} a month${where} (rule ${rule.version}), judged on ${judged}. This is a warning only: nothing is posted or changed by it.${note}${caveat}`,
  };
}
