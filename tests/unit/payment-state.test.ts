import { describe, expect, it } from "vitest";
import { PaymentStatus } from "@prisma/client";
import { PAYMENT_STATE_LABEL, PAYMENT_STATES, derivePaymentState } from "@/lib/payroll/payment-state";

/**
 * Payroll governance step 2: the payment state of a payroll is worked out from its payment batches every time it is asked for; it is never stored,
 * so it cannot disagree with the batches. It is separate from the payroll's own status (a run can be Reconciled while payment is still going out).
 */
const b = (...s: Array<"PENDING" | "PAID" | "FAILED">) => s.map((status) => ({ status }));

describe("the payment state of a payroll", () => {
  it("is Unpaid when no payment batch has been made", () => {
    expect(derivePaymentState({ batches: [], fileExported: false })).toBe("UNPAID");
    expect(derivePaymentState({ batches: [], fileExported: true })).toBe("UNPAID"); // a file with no batch behind it is not a payment
  });

  it("is Unpaid when batches exist but nothing has gone to the bank", () => {
    expect(derivePaymentState({ batches: b("PENDING", "PENDING"), fileExported: false })).toBe("UNPAID");
  });

  it("is Processing when a bank file has been made and nothing is paid yet", () => {
    expect(derivePaymentState({ batches: b("PENDING"), fileExported: true })).toBe("PROCESSING");
  });

  it("is Partly paid when some batches are paid and the rest are still pending", () => {
    expect(derivePaymentState({ batches: b("PAID", "PENDING"), fileExported: false })).toBe("PARTIALLY_PAID");
    expect(derivePaymentState({ batches: b("PAID", "PENDING", "PENDING"), fileExported: true })).toBe("PARTIALLY_PAID");
  });

  it("is Paid only when every batch is paid", () => {
    expect(derivePaymentState({ batches: b("PAID"), fileExported: false })).toBe("PAID");
    expect(derivePaymentState({ batches: b("PAID", "PAID", "PAID"), fileExported: true })).toBe("PAID");
  });

  it("is Failed when any batch failed and not all are paid, even if some were paid (it needs attention)", () => {
    expect(derivePaymentState({ batches: b("FAILED"), fileExported: true })).toBe("FAILED");
    expect(derivePaymentState({ batches: b("PAID", "FAILED"), fileExported: true })).toBe("FAILED");
    expect(derivePaymentState({ batches: b("FAILED", "PENDING"), fileExported: false })).toBe("FAILED");
  });

  it("does not depend on the order of the batches", () => {
    expect(derivePaymentState({ batches: b("PENDING", "PAID"), fileExported: false })).toBe(derivePaymentState({ batches: b("PAID", "PENDING"), fileExported: false }));
  });

  it("covers every batch status the database has, so a new one cannot be forgotten", () => {
    for (const status of Object.values(PaymentStatus)) {
      expect(PAYMENT_STATES, status).toContain(derivePaymentState({ batches: [{ status }], fileExported: true }));
    }
  });

  it("has plain words for every state", () => {
    expect(Object.keys(PAYMENT_STATE_LABEL).sort()).toEqual([...PAYMENT_STATES].sort());
    expect(PAYMENT_STATE_LABEL.UNPAID).toBe("Not yet paid");
    expect(PAYMENT_STATE_LABEL.PARTIALLY_PAID).toBe("Partly paid");
  });
});
