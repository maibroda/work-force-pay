import { mulPct, pctToRate, sumKobo, type Kobo } from "@/lib/money-exact";
import { addWorkingDays } from "@/lib/payroll-calendar";

/**
 * Payroll governance step 4a: the reconciliation waiver, as pure rules (docs/plans/payroll-governance-plan.md).
 *
 * A waiver is a controlled exception to the three-way tie-out (payslips, ledger, bank payments equal to the kobo). It is an INDICATOR beside the payroll's status: it never
 * makes a payroll Reconciled, and the real tie-out result is kept as it was. Everything here is whole kobo (money-exact.ts), with no floating point.
 */

/** Materiality (the founder's decision of 2026-12-10): the GREATER of N10,000 or 0.1% of the net payroll. */
export const MATERIALITY_FLOOR_KOBO = 1_000_000 as Kobo;
const MATERIALITY_PCT_OF_NET = "0.1";

export function materialityThreshold(netPayroll: Kobo): Kobo {
  const pct = mulPct(netPayroll, pctToRate(MATERIALITY_PCT_OF_NET));
  return (pct > MATERIALITY_FLOOR_KOBO ? pct : MATERIALITY_FLOOR_KOBO) as Kobo;
}

/** A difference is material once it REACHES the threshold (the stricter reading of "material": at the threshold is already material). */
export const isMaterial = (amount: Kobo, threshold: Kobo): boolean => amount >= threshold;

/**
 * The gap between the figures that exist: the widest distance between any two of them. Related differences are counted ONCE (three figures that disagree by 5, 3 and 2
 * are a gap of 5, not 10). A figure that does not exist yet is left out. With fewer than two figures there is nothing to compare, so the gap is zero.
 */
export function tieOutGap(f: { payslips: Kobo; ledger: Kobo | null; bank: Kobo | null }): Kobo {
  const present = [f.payslips, f.ledger, f.bank].filter((x): x is Kobo => x !== null);
  if (present.length < 2) return 0 as Kobo;
  return (Math.max(...present) - Math.min(...present)) as Kobo;
}

/**
 * The critical categories. FIXED CENTRALLY: constants (and a check in the database), not a company setting, so no company can remove one or add a way round them. An open
 * critical finding blocks the waiver, the tie-out (reconciliation) and archiving until it is resolved.
 */
export const CRITICAL_CATEGORIES = [
  { code: "SUSPECTED_FRAUD", label: "Suspected fraud" },
  { code: "DUPLICATE_PAYMENT", label: "Duplicate payment" },
  { code: "UNAUTHORISED_BANKING_CHANGE", label: "Unauthorised banking change" },
  { code: "UNEXPLAINED_PAYMENT_DISCREPANCY", label: "Unexplained payment discrepancy" },
  { code: "PAYROLL_DATA_MANIPULATION", label: "Payroll data manipulation" },
] as const;
export type CriticalCategory = (typeof CRITICAL_CATEGORIES)[number]["code"];
export const isCriticalCategory = (code: string): code is CriticalCategory => CRITICAL_CATEGORIES.some((c) => c.code === code);
export const criticalLabel = (code: string): string => CRITICAL_CATEGORIES.find((c) => c.code === code)?.label ?? code;

/** The ordinary reasons a payroll can be out and be waived. A critical category is never one of these. */
export const WAIVER_ITEM_CATEGORIES = [
  { code: "PAYMENT_IN_TRANSIT", label: "Payment in transit (released, not yet cleared)" },
  { code: "RETURNED_PAYMENT", label: "Returned or failed payment" },
  { code: "BANK_CHARGE", label: "Bank charge" },
  { code: "TIMING_DIFFERENCE", label: "Timing difference between the ledger and the bank" },
  { code: "OTHER_EXPLAINED", label: "Other, explained in the note" },
] as const;
export const isWaiverItemCategory = (code: string): boolean => WAIVER_ITEM_CATEGORIES.some((c) => c.code === code);
export const waiverItemLabel = (code: string): string => WAIVER_ITEM_CATEGORIES.find((c) => c.code === code)?.label ?? code;

export type WaiverItemInput = { category: string; amountKobo: Kobo; note: string };
export type WaiverInput = {
  reason: string;
  investigation: string;
  items: WaiverItemInput[];
  /** The widest distance between the figures that exist (tieOutGap). */
  gap: Kobo;
  threshold: Kobo;
  /** Figures that do not exist yet ("ledger", "bank"). */
  missingFigures: string[];
  openCriticalFindings: number;
};

/** Everything that stops the waiver being asked for or approved, in plain words. Empty means it may go ahead. */
export function waiverProblems(w: WaiverInput): string[] {
  const out: string[] = [];
  if (!w.reason.trim()) out.push("Give the reason for the waiver.");
  if (w.openCriticalFindings > 0)
    out.push(`There ${w.openCriticalFindings === 1 ? "is an open critical finding" : `are ${w.openCriticalFindings} open critical findings`} on this payroll: ${w.openCriticalFindings === 1 ? "it has" : "they have"} to be resolved before a waiver.`);

  for (const i of w.items) {
    if (isCriticalCategory(i.category)) out.push(`"${criticalLabel(i.category)}" is a critical category: raise it as a critical finding and resolve it, it cannot be waived as an outstanding item.`);
    else if (!isWaiverItemCategory(i.category)) out.push(`"${i.category}" is not a category of outstanding item.`);
    if (!(i.amountKobo > 0)) out.push("Every outstanding item needs an amount above zero.");
  }

  if (w.gap > 0 && w.items.length === 0) out.push("List the outstanding items that explain the difference (at least one outstanding item).");

  const explained = sumKobo(w.items.filter((i) => i.amountKobo > 0).map((i) => i.amountKobo));
  if (explained > w.gap) out.push("The outstanding items add up to more than the difference between the figures.");
  const unexplained = (w.gap - explained) as Kobo;
  if (unexplained > 0 && isMaterial(unexplained, w.threshold)) out.push("Part of the difference is unexplained and is material: it has to be investigated and explained before a waiver.");

  // a material difference (all the related differences added together) has to be investigated, and each item described
  if (isMaterial(w.gap, w.threshold)) {
    if (!w.investigation.trim()) out.push("The difference is material, so it has to be investigated first: write down what was checked and what was found.");
    if (w.items.some((i) => !i.note.trim())) out.push("Describe every outstanding item: a difference this size has to be explained item by item.");
  }
  return out;
}

/** The follow-up to bring the payroll to a real reconciliation: ten working days after the waiver is approved (a proposal: the founder gave no number). */
export const FOLLOW_UP_WORKING_DAYS = 10;
export const followUpDueDate = (approvedOn: string): string => addWorkingDays(approvedOn, FOLLOW_UP_WORKING_DAYS);

export type FollowUpState = "OPEN" | "OVERDUE";
export function followUpState(dueOn: string, today: string): FollowUpState {
  return today > dueOn ? "OVERDUE" : "OPEN";
}
