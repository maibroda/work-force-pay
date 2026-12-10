-- Reverses 20270207090000_payroll_review_step: removes the review columns and the per-company switch.
-- DESTRUCTIVE ONCE USED: every recorded reviewer and review time, and every company's "review required" choice, is LOST. No payroll figure changes.
-- It CANNOT remove the three run statuses (REVIEWED, RECONCILED, ARCHIVED): PostgreSQL cannot drop a value from an enum type. They stay in the
-- type, unused, which is harmless as long as no run is in one of them. BEFORE running this, check that none is:
--   SELECT status, count(*) FROM "PayrollRun" WHERE status IN ('REVIEWED','RECONCILED','ARCHIVED') GROUP BY status;
-- and if any run is, move it back first (REVIEWED runs back to CALCULATED, with a RunStatusEvent explaining why). Run it only on a database being
-- rolled back as a whole, after a backup if payroll runs have been reviewed.

ALTER TABLE "Organization" DROP COLUMN "payrollReviewRequired";
ALTER TABLE "PayrollRun" DROP COLUMN "reviewedBy", DROP COLUMN "reviewedByUserId", DROP COLUMN "reviewedAt", DROP COLUMN "selfReviewed";
