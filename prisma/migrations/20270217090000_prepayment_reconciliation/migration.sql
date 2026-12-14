-- Payroll controls phase 2, piece P6: reconciliation before payment (requirement 6 of docs/plans/payroll-controls-phase2-plan.md; plan: docs/plans/payroll-two-stage-reconciliation-p6.md;
-- founder decision D5 of 2026-12-11 and the answers of 2026-12-13).
-- Additive only: three nullable columns on the payroll run. No existing row is rewritten and nothing is back-filled: a payroll has no "reconciled before payment" certificate until
-- someone certifies it. The payroll's STATUS does not change with this stage (Reconciled stays the final, after-payment state).

ALTER TABLE "PayrollRun" ADD COLUMN "prePaymentReconciledBy" TEXT, ADD COLUMN "prePaymentReconciledByUserId" TEXT, ADD COLUMN "prePaymentReconciledAt" TIMESTAMP(3);

-- all three are set together, or none are
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_prepayment_reconciled_together_check" CHECK (
  ("prePaymentReconciledAt" IS NULL AND "prePaymentReconciledBy" IS NULL AND "prePaymentReconciledByUserId" IS NULL)
  OR ("prePaymentReconciledAt" IS NOT NULL AND "prePaymentReconciledBy" IS NOT NULL AND "prePaymentReconciledByUserId" IS NOT NULL)
);
