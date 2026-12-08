/**
 * Legal governance, PIECE G1 (docs/plans/legal-governance-plan.md): the seven policies P1 to P7 of the legal and payroll-tax review register (docs/legal-review/hourly-payroll-policies-review.md), and what a recorded review must contain.
 * Pure: no database, no framework. The review record is the ADVISER'S: this module only says what counts as a complete record, and never what the advice is. No text here describes any policy as legally approved.
 */
export const POLICY_REFS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const;
export type PolicyRef = (typeof POLICY_REFS)[number];

export interface PolicyDefinition {
  ref: PolicyRef;
  name: string;
  category: string;
  /** The settings and rules this policy is about (what a later activation gate will watch). */
  governs: string[];
  /** What the company has decided and the software does today: company policy, not a legal conclusion. */
  summary: string;
}

export const POLICY_DEFINITIONS: readonly PolicyDefinition[] = [
  {
    ref: "P1",
    name: "Paid sick days",
    category: "Leave",
    governs: ["Paid sick days a year (the leave policy)", "The medical certificate and independent HR approval"],
    summary: "Company policy: twelve paid sick days a year for people paid by the hour (the founder's figure, 2026-12-08), on a medical certificate and HR approval by someone other than the person who recorded it and the employee; the first twelve working days of the leave year, in date order, on usual days only.",
  },
  {
    ref: "P2",
    name: "Leave pay for hourly employees",
    category: "Pay",
    governs: ["The leave pay percentage (the payroll rule and the contract rate)", "The leave pay basis"],
    summary: "Company policy: leave pay of 2.5% of the Basic part of the pay for hours worked, added to gross and taxed and counted for pension like the hours; a contract may set its own percentage.",
  },
  {
    ref: "P3",
    name: "Three-month averaging on gross earnings",
    category: "Pay",
    governs: ["The averaging method and the number of months", "The kinds of day that count (weekday, weekend, public holiday)"],
    summary: "Company policy: paid sick days and public holidays not worked are paid at the average daily gross earnings of the three months before, excluding leave, sick and holiday pay.",
  },
  {
    ref: "P4",
    name: "Twelve-month eligibility wait",
    category: "Leave",
    governs: ["The months of service before each entitlement (the leave policy)"],
    summary: "Company policy: annual leave, paid sick days, paid public holidays not worked and leave pay are due only after twelve months of service.",
  },
  {
    ref: "P5",
    name: "PAYE, pension and NHF treatment",
    category: "Tax",
    governs: ["The statutory rules (PAYE, pension, NHF, employer contributions)", "The treatment of leave, sick and holiday pay and of supplementary payroll earnings"],
    summary: "As built: leave, sick, holiday and supplementary pay are part of gross, taxed and counted for pension like the hours. Open question for the tax adviser: whether pension and NHF taken from a supplementary payment are reliefs against the PAYE on that payment.",
  },
  {
    ref: "P6",
    name: "Late holiday shifts and recovery of overpayments",
    category: "Pay",
    governs: ["The holiday adjustment and its review", "The recovery switch and the cap on deductions", "Waiving a balance", "Deductions in an exit settlement"],
    summary: "As built: a late-approved holiday shift is corrected through the next open payroll; an overpayment can be recovered within a cap with the rest carried forward, only while the company's recovery switch is on, which is off by default.",
  },
  {
    ref: "P7",
    name: "Sensitive sickness data",
    category: "Privacy",
    governs: ["Access to medical certificates and sickness records", "The record of who opened sickness records, and who was refused", "Retention of sickness records", "What the audit log may hold"],
    summary: "As built: medical certificates are in the restricted document store, supervisors do not see sickness records, every opening of a sensitive document is audited, every opening of the sickness records by someone else is recorded by reference and not by person (and a refused attempt is recorded), a person's own data export includes their sickness spells, and the audit log holds ids and numbers only, never an illness.",
  },
];

export type ReviewOutcome = "OUTSTANDING" | "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" | "CONFLICT";

export interface ReviewEvidenceInput {
  title: string;
  reference: string;
  description?: string;
}

export interface ReviewInput {
  outcome: ReviewOutcome;
  reviewerName: string;
  reviewerFirm: string;
  reviewerCapacity: string;
  /** YYYY-MM-DD. */
  submittedOn: string;
  reviewedOn: string;
  approvedWording?: string;
  requiredAmendments?: string;
  evidence: ReviewEvidenceInput[];
  /** The values the review approved, for a policy that is a setting (piece G3): checked by validateApprovedValues. */
  approvedValues?: Record<string, unknown> | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const blank = (s: string | undefined) => !s || !s.trim();

/**
 * The plain-language problems with a review record, empty when it is complete. A record needs the reviewer, their firm and capacity, both dates (not in the future; reviewed on or after submitted), the outcome, evidence, the approved wording for
 * an approving outcome and the amendments for approved-with-amendments and for a conflict. The outcome OUTSTANDING is never recorded: it is only the state before any review.
 */
export function validateReview(i: ReviewInput, todayIso: string): string[] {
  const out: string[] = [];
  if (i.outcome === "OUTSTANDING") out.push("The outcome OUTSTANDING cannot be recorded: it is the state before a review. Choose approved as built, approved with amendments or conflict.");
  if (blank(i.reviewerName)) out.push("Enter the reviewer's name.");
  if (blank(i.reviewerFirm)) out.push("Enter the reviewer's professional firm.");
  if (blank(i.reviewerCapacity)) out.push("Enter the reviewer's capacity or qualification.");
  const sOk = isRealDate(i.submittedOn ?? "");
  const rOk = isRealDate(i.reviewedOn ?? "");
  if (!sOk) out.push("Enter the date the policy was submitted for review as a date (YYYY-MM-DD).");
  if (!rOk) out.push("Enter the date it was reviewed as a date (YYYY-MM-DD).");
  if (sOk && i.submittedOn > todayIso) out.push("The date submitted for review cannot be in the future.");
  if (rOk && i.reviewedOn > todayIso) out.push("The date reviewed cannot be in the future.");
  if (sOk && rOk && i.reviewedOn < i.submittedOn) out.push("The review date cannot be before the date it was submitted.");
  if (!i.evidence?.length) out.push("Attach at least one piece of evidence (the advice or document the review rests on).");
  else if (i.evidence.some((e) => blank(e.title) || blank(e.reference))) out.push("Each piece of evidence needs a title and a reference.");
  if ((i.outcome === "APPROVED_AS_BUILT" || i.outcome === "APPROVED_WITH_AMENDMENTS") && blank(i.approvedWording)) out.push("Enter the approved wording of the policy.");
  if (i.outcome === "APPROVED_WITH_AMENDMENTS" && blank(i.requiredAmendments)) out.push("Enter the required amendments.");
  if (i.outcome === "CONFLICT" && blank(i.requiredAmendments)) out.push("Enter the reviewer's findings and recommended amendments for the conflict.");
  return out;
}
