-- Reverses 20270217090000_prepayment_reconciliation.
-- DESTRUCTIVE ONCE USED: who certified a payroll before payment, and when, is LOST for every payroll that was certified. Take a backup first if any payroll carries a certificate.
-- It refuses to run while any payroll that has been certified is still waiting to be released, because dropping the certificate would not change what was released but would leave
-- that payroll without the proof the release gate asks for.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PayrollRun" r WHERE r."prePaymentReconciledAt" IS NOT NULL AND r."status"::text = 'LOCKED') THEN
    RAISE EXCEPTION 'Some locked payrolls are certified as reconciled before payment and not yet released. Release or leave them first.';
  END IF;
END $$;

ALTER TABLE "PayrollRun" DROP CONSTRAINT "PayrollRun_prepayment_reconciled_together_check";
ALTER TABLE "PayrollRun" DROP COLUMN "prePaymentReconciledBy", DROP COLUMN "prePaymentReconciledByUserId", DROP COLUMN "prePaymentReconciledAt";

COMMIT;
