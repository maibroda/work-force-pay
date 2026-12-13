-- Reverses 20270215090000_payroll_review_record. WARNING: this destroys every payroll review record (evidence of who reviewed a payroll and what they found). Take a backup first.
DROP TRIGGER IF EXISTS "PayrollReviewRecord_append_only" ON "PayrollReviewRecord";
DROP FUNCTION IF EXISTS "payroll_review_record_append_only"();
DROP TABLE IF EXISTS "PayrollReviewRecord";
