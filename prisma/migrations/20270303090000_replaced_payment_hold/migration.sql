-- A payment that was tried again and is then reported paid holds the payroll (founder decision 2026-12-26, option B2).
-- One more kind of payment hold is allowed. Only the list in the check changes: no table, column or row is touched.

ALTER TABLE "PaymentException" DROP CONSTRAINT "PaymentException_category_check";
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_category_check" CHECK ("category" IN ('DUPLICATE_EMPLOYEE', 'SHARED_ACCOUNT', 'NO_BANK_DETAILS', 'REPLACED_PAYMENT_PAID'));
