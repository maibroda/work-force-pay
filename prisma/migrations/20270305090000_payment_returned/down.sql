-- Reverses 20270305090000_payment_returned. It refuses to run once any payment has been recorded as returned: the history is append-only and there is no earlier
-- status to give such a payment without changing what happened to it.

-- One transaction, so that a refusal below undoes the whole script however it is run.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentOutcomeEvent" WHERE "outcome" = 'RETURNED') OR EXISTS (SELECT 1 FROM "PaymentTransaction" WHERE "status"::text = 'RETURNED') THEN
    RAISE EXCEPTION 'Some payments have been returned by the bank. Leave this migration in place.';
  END IF;
END $$;

ALTER TABLE "PaymentOutcomeEvent" DROP CONSTRAINT "PaymentOutcomeEvent_outcome_check";
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_outcome_check" CHECK ("outcome" IN ('PAID', 'FAILED', 'REJECTED'));

-- a value cannot be removed from a type: make the type again without it (used by PaymentBatch, PaymentTransaction and StatutoryRemittance)
ALTER TYPE "PaymentStatus" RENAME TO "PaymentStatus_old";
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REJECTED');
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
