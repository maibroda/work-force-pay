-- Reverses 20270303090000_replaced_payment_hold. Nothing is deleted. It refuses to run once a hold of the new kind exists: a payment hold is evidence and cannot be removed.

-- One transaction, so that a refusal below undoes the whole script however it is run.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentException" WHERE "category" = 'REPLACED_PAYMENT_PAID') THEN
    RAISE EXCEPTION 'Some payrolls have a hold for a replaced payment that was paid. Leave this migration in place.';
  END IF;
END $$;

ALTER TABLE "PaymentException" DROP CONSTRAINT "PaymentException_category_check";
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_category_check" CHECK ("category" IN ('DUPLICATE_EMPLOYEE', 'SHARED_ACCOUNT', 'NO_BANK_DETAILS'));

COMMIT;
