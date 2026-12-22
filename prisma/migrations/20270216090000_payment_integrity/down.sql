-- Reverses 20270216090000_payment_integrity.
-- DESTRUCTIVE ONCE USED: every payment exception (and who resolved it, and why), every payment outcome with its evidence and reason, every retry link and every approved
-- fingerprint is LOST. Take a backup first if any of them exist. It refuses to run while any payment is REJECTED, because there is no other status to put it back to
-- without silently changing what happened to that payment.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentTransaction" WHERE "status"::text = 'REJECTED') THEN
    RAISE EXCEPTION 'Some payments are REJECTED. There is no earlier status to give them: leave this migration in place.';
  END IF;
END $$;

DROP TRIGGER "PaymentOutcomeEvent_append_only" ON "PaymentOutcomeEvent";
DROP FUNCTION "payment_outcome_event_append_only"();
DROP TABLE "PaymentOutcomeEvent";

DROP TRIGGER "PaymentException_guard" ON "PaymentException";
DROP FUNCTION "payment_exception_guard"();
DROP TABLE "PaymentException";

ALTER TABLE "PaymentTransaction" DROP CONSTRAINT "PaymentTransaction_retryOfId_fkey";
DROP INDEX "PaymentTransaction_retryOfId_idx";
ALTER TABLE "PaymentTransaction" DROP COLUMN "retryOfId";

ALTER TABLE "PayrollRun" DROP COLUMN "approvedFingerprint", DROP COLUMN "approvedCount", DROP COLUMN "approvedNet", DROP COLUMN "approvedFingerprintAt";

-- a value cannot be removed from a type: make the type again without it (used by PaymentBatch, PaymentTransaction and StatutoryRemittance)
ALTER TYPE "PaymentStatus" RENAME TO "PaymentStatus_old";
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');
ALTER TABLE "PaymentBatch" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "PaymentBatch" ALTER COLUMN "status" TYPE "PaymentStatus" USING ("status"::text::"PaymentStatus");
ALTER TABLE "PaymentBatch" ALTER COLUMN "status" SET DEFAULT 'PENDING';
ALTER TABLE "PaymentTransaction" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "PaymentTransaction" ALTER COLUMN "status" TYPE "PaymentStatus" USING ("status"::text::"PaymentStatus");
ALTER TABLE "PaymentTransaction" ALTER COLUMN "status" SET DEFAULT 'PENDING';
ALTER TABLE "StatutoryRemittance" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "StatutoryRemittance" ALTER COLUMN "status" TYPE "PaymentStatus" USING ("status"::text::"PaymentStatus");
ALTER TABLE "StatutoryRemittance" ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE "PaymentStatus_old";

COMMIT;
