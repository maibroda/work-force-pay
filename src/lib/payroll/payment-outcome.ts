/**
 * Pure rules for what happened to each payment (payroll controls P5). No database here.
 *
 * PENDING is outstanding. A payment ends PAID, FAILED (the bank could not pay it; it can be tried again) or REJECTED (the bank refused it; the details need correcting, so it
 * cannot be tried again as it was: see payAgainProblem). A PAID salary the bank later sends back is RETURNED, and is paid again as a rejected one is.
 * A batch, and then the payroll, is PAID only when nothing is outstanding, failed, rejected or returned.
 */
export const PAYMENT_OUTCOMES = ["PAID", "FAILED", "REJECTED", "RETURNED"] as const;
export type PaymentOutcome = (typeof PAYMENT_OUTCOMES)[number];
export type TransactionState = "PENDING" | PaymentOutcome;
export type BatchState = "PENDING" | "PAID" | "FAILED";

export const MIN_OUTCOME_REASON = 5;

/** Which new outcome a payment in this state may be given. A paid payment can only be sent back by the bank; a failed one can still be confirmed paid late. */
export function outcomeAllowed(from: TransactionState, to: PaymentOutcome): boolean {
  if (from === "PENDING") return to !== "RETURNED";
  if (from === "PAID") return to === "RETURNED";
  if (from === "FAILED") return to === "PAID";
  return false;
}

/** Whether this is a CONFIRMATION: a payment already paid (the batch was released) gets a bank statement line or the bank's own reference as evidence. Its status does not change. */
export const confirmsPaid = (from: TransactionState, to: PaymentOutcome): boolean => from === "PAID" && to === "PAID";

/** A batch from its payments: PAID when every one is paid; FAILED when none is outstanding and some failed or were rejected; PENDING otherwise. */
export function batchStateOf(states: readonly TransactionState[]): BatchState {
  if (states.length === 0) return "PENDING";
  if (states.every((s) => s === "PAID")) return "PAID";
  if (states.some((s) => s === "PENDING")) return "PENDING";
  return "FAILED";
}

/** Whether a payment may be recorded as paid outside the bank (cheque, cash, a separate transfer): only a rejected or returned one, and only through its own two-person step. */
export const paidOutsideAllowed = (from: TransactionState): boolean => from === "REJECTED" || from === "RETURNED";

/** Whether a payment may be tried again AS IT WAS: only a failed one. */
export const canRetry = (s: TransactionState): boolean => s === "FAILED";

export type PaidTo = { bankName: string | null; accountNumber: string | null; accountName: string | null };
const samePlace = (a: PaidTo, b: PaidTo) => a.bankName === b.bankName && a.accountNumber === b.accountNumber && a.accountName === b.accountName;

/**
 * Whether a payment the bank REJECTED or RETURNED may be paid again, to the employee's current bank details (docs/plans/rejected-payment-closeout.md). Null when it may, otherwise why not.
 * The details must differ from the rejected ones and be exactly those of the last approved change (not typed straight onto the record), and whoever asked for a change
 * to them may not be the one who pays.
 */
export function payAgainProblem(p: { rejected: PaidTo; current: PaidTo; approved: PaidTo | null; requesterIds: readonly string[]; userId: string; returned?: boolean }): string | null {
  if (!p.approved || !samePlace(p.approved, p.current) || samePlace(p.current, p.rejected))
    return `Only a failed payment can be tried again as it was. This one was ${p.returned ? "sent back" : "rejected"} by the bank: it can be paid again once corrected bank details have been approved through a change request.`;
  if (p.requesterIds.includes(p.userId)) return "You asked for this change to the bank details, so someone else has to pay this again.";
  return null;
}

/** Reads the optional status column of a bank statement line: PAID, FAILED, REJECTED (any case, also "SUCCESS", "SUCCESSFUL", "REJECT"). Nothing when blank. */
export function statementOutcome(raw: string | undefined): PaymentOutcome | null | "UNKNOWN" {
  const v = (raw ?? "").trim().toUpperCase();
  if (!v) return null;
  if (["PAID", "SUCCESS", "SUCCESSFUL", "COMPLETED"].includes(v)) return "PAID";
  if (["FAILED", "FAIL", "FAILURE"].includes(v)) return "FAILED";
  if (["REJECTED", "REJECT", "RETURNED"].includes(v)) return "REJECTED";
  return "UNKNOWN";
}
