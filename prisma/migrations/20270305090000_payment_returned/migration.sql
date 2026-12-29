-- A salary the bank sends back after it was paid (docs/plans/returned-salary-payment.md): a payment may become RETURNED, and the history may say so.
ALTER TYPE "PaymentStatus" ADD VALUE 'RETURNED';

ALTER TABLE "PaymentOutcomeEvent" DROP CONSTRAINT "PaymentOutcomeEvent_outcome_check";
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_outcome_check" CHECK ("outcome" IN ('PAID', 'FAILED', 'REJECTED', 'RETURNED'));
