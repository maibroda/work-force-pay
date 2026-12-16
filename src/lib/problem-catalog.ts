/**
 * The hand-written problem catalog (founder's decision, 2026-12-15, question 4: accept 16 hand-written entries plus the classifier in src/lib/problem.ts, instead of a build-failing test on every
 * thrown code). Each entry has a fixed REFERENCE (PAY-001...) that support and users can quote, and says what to do next. Pure: no database, no server code.
 *
 * An entry is WIRED when a real message in the app already stands for it (the classifier or a thrown Problem then carries its reference). The others describe checks the app does not make yet, or a
 * warning that the People check shows rather than an error that is thrown; they are listed here with the reason, so none is forgotten and none is attached to a message that means something else.
 * Entries hold fixed wording only: never a name, an amount or an employee number.
 */
import type { Problem } from "./problem";

export type CatalogEntry = { ref: string; problem: Problem; /** Where it shows today, or why it does not yet. */ wiring: string };

const p = (code: string, title: string, cause: string, nextStep: string, fixPath?: string, fixLabel?: string): Problem => ({ code, title, cause, nextStep, fixPath, fixLabel, retry: false });

export const CATALOG: CatalogEntry[] = [
  { ref: "PAY-001", wiring: "wired: the missing payroll rule error (statutory.ts)", problem: p("RULE_MISSING_PAYROLL", "No payroll rule covers this date", "The company has no payroll rule in force on the last day of the payroll period.", "Create a payroll rule that covers that day.", "/settings/payroll-rules", "Open Payroll rules") },
  { ref: "PAY-002", wiring: "wired: the missing PAYE rule error (statutory.ts)", problem: p("RULE_MISSING_TAX", "No tax rule or bands for this date", "The company has no PAYE rule in force on the last day of the payroll period.", "Add a PAYE rule that covers that day.", "/settings/statutory", "Open Statutory rules") },
  { ref: "PAY-003", wiring: "wired: the missing employer cost rule error (statutory.ts)", problem: p("RULE_MISSING_EMPLOYER_COST", "Employer cost rules missing (NSITF, ITF)", "The company has no employer cost rule in force on the last day of the payroll period.", "Add the employer cost rule.", "/settings/employer-costs", "Open Employer cost rules") },
  { ref: "PAY-004", wiring: "not wired: a missing pay rate is a payroll finding (NO_RATE), not a thrown error", problem: p("PERSON_NO_PAY_PROFILE", "This person has no pay profile", "Nothing says how this person is paid.", "Open the person and set their pay.", "/employees", "Open Employees") },
  { ref: "PAY-005", wiring: "not wired: no message says 'period is not open' today", problem: p("PERIOD_NOT_OPEN", "Period is not open", "The payroll period has been approved or closed, so it cannot take changes.", "Ask the person who approves the period to reopen it.", "/payroll/periods", "Open Payroll periods") },
  { ref: "PAY-006", wiring: "not wired: a missing bank account is a People check finding (BANK_MISSING), not a thrown error", problem: p("PERSON_NO_BANK", "This person has no bank account", "There are no bank details to pay into.", "Add the bank details.", "/employees", "Open Employees") },
  { ref: "PAY-007", wiring: "not wired: missing pension details are a payroll finding (PENSION_DETAILS), not a thrown error", problem: p("PERSON_NO_PENSION", "Pension details missing (fund administrator or RSA PIN)", "The pension administrator or RSA PIN is not recorded.", "Add the pension details.", "/employees", "Open Employees") },
  { ref: "PAY-008", wiring: "not wired: the deduction cap messages name figures, so they are left as plain text", problem: p("DEDUCTIONS_OVER_CAP", "Deductions exceed the cap or take-home floor", "The deductions would take the person below the take-home floor or over the cap.", "Review the deductions.", "/payroll/deductions", "Open Deductions") },
  { ref: "PAY-009", wiring: "wired: 'Only an approved payroll can be locked.' (classifier)", problem: p("RUN_NOT_APPROVED", "Run must be approved before it is locked", "Locking is the step after approval.", "Send the payroll for approval, and lock it once it is approved.", "/payroll/runs", "Open Payroll runs") },
  { ref: "INV-001", wiring: "wired: 'Invoices can only be generated from a locked payroll.' (classifier)", problem: p("INVOICE_PAYROLL_NOT_LOCKED", "Payroll is not locked for this period", "Invoices are made from a locked payroll.", "Lock the payroll, then generate the invoices.", "/payroll/runs", "Open Payroll runs") },
  { ref: "INV-002", wiring: "not wired: waits for the commercial terms work (contracts have no commercial model field yet)", problem: p("CONTRACT_NO_COMMERCIAL_MODEL", "Contract has no commercial model", "The contract does not say how it is charged.", "Open the contract and set its commercial terms.", "/contracts", "Open Contracts") },
  { ref: "INV-003", wiring: "not wired: no check of client billing details exists yet", problem: p("CLIENT_BILLING_INCOMPLETE", "Client billing details or tax codes missing", "The client's billing address or tax codes are not complete.", "Complete the client's billing details.", "/clients", "Open Clients") },
  { ref: "INV-004", wiring: "wired: 'No GL mapping for payroll head X.' (classifier)", problem: p("GL_MAPPING_MISSING", "No GL mapping", "A payroll item has no ledger account to post to.", "Map the payroll item to a ledger account.", "/accounting/mapping", "Open the ledger mapping") },
  { ref: "CON-001", wiring: "not wired: waits for the commercial terms work (no share or margin check on contracts yet)", problem: p("CONTRACT_SHARE_OR_MARGIN", "Share above 100% or margin negative", "The shares or costs in the contract do not add up.", "Adjust the commercial terms.", "/contracts", "Open Contracts") },
  { ref: "PPL-001", wiring: "not wired: an employee cannot be saved without a category today", problem: p("PERSON_NO_CATEGORY", "This person has no category", "The person is not placed in a category.", "Set the category.", "/employees", "Open Employees") },
  { ref: "PPL-002", wiring: "not wired: the duplicate bank account message names a person and is long, so it is left as plain text; the People check also reports it (DUPLICATE_BANK_ACCOUNT)", problem: p("DUPLICATE_STAFF_OR_BANK", "Duplicate staff ID or bank account", "Two people share a staff number or a bank account.", "Review the duplicate.", "/employees", "Open Employees") },
];

export const catalogEntry = (ref: string): CatalogEntry | undefined => CATALOG.find((e) => e.ref === ref);
/** The reference of a problem code, if the catalog has an entry for it. */
export const refForCode = (code: string): string | undefined => CATALOG.find((e) => e.problem.code === code)?.ref;
/** A problem with its catalog reference filled in. */
export function withRef(problem: Problem): Problem {
  const ref = refForCode(problem.code);
  return ref ? { ...problem, ref } : problem;
}
export const WIRED = CATALOG.filter((e) => e.wiring.startsWith("wired"));
