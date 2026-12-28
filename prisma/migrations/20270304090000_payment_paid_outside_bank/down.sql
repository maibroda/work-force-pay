-- Reverses 20270304090000_payment_paid_outside_bank. It refuses to run once any request exists: a request is evidence of who asked for and approved a payment.

-- One transaction, so that a refusal below undoes the whole script however it is run.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentOutsideBankRequest") THEN
    RAISE EXCEPTION 'Some payments have requests to be recorded as paid outside the bank. Leave this migration in place.';
  END IF;
END $$;

DROP TABLE "PaymentOutsideBankRequest";
DROP FUNCTION "payment_outside_bank_guard"();

COMMIT;
