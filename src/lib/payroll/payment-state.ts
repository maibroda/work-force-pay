import type { PaymentStatus } from "@prisma/client";

/**
 * Where the payment of a payroll stands. Worked out from the payroll's payment batches every time it is needed, never stored, so it cannot disagree with them.
 * A batch holding a payment that was tried again is judged by the payments still standing in it (paymentStateOfRun).
 * It is separate from the payroll's own status: a payroll can be Reconciled (payslips, ledger and bank agree) while payment is still going out.
 *
 *   no batch                                  Unpaid
 *   every batch paid                          Paid
 *   any batch failed (and not all paid)       Failed        (needs attention, even if some were paid)
 *   some paid, the rest pending               Partly paid
 *   none paid, a bank file has been made      Processing
 *   none paid, no bank file yet               Unpaid
 */
export const PAYMENT_STATES = ["UNPAID", "PROCESSING", "PARTIALLY_PAID", "PAID", "FAILED"] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = {
  UNPAID: "Not yet paid",
  PROCESSING: "Payment file sent",
  PARTIALLY_PAID: "Partly paid",
  PAID: "Paid",
  FAILED: "Payment failed",
};

export function derivePaymentState(input: { batches: ReadonlyArray<{ status: PaymentStatus }>; fileExported: boolean }): PaymentState {
  const { batches, fileExported } = input;
  if (batches.length === 0) return "UNPAID";
  const paid = batches.filter((b) => b.status === "PAID").length;
  if (paid === batches.length) return "PAID";
  if (batches.some((b) => b.status === "FAILED")) return "FAILED";
  if (paid > 0) return "PARTIALLY_PAID";
  return fileExported ? "PROCESSING" : "UNPAID";
}
