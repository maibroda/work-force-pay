-- Reverses 20270202090000_bulk_onboarding_staging: removes the three onboarding tables, their two types and the company switch.
-- DESTRUCTIVE ONCE USED: every uploaded workbook (encrypted), batch record and issue list is LOST. Nothing in pay, tax, employees, clients or sites ever read these in phase 2, so no payroll figure changes.
-- Run it only on a database that is being rolled back as a whole, and after a backup if batches have been uploaded.

DROP TABLE "OnboardingIssue";
DROP TABLE "OnboardingBatchFile";
DROP TABLE "OnboardingBatch";
DROP TYPE "OnboardingIssueSeverity";
DROP TYPE "OnboardingBatchStatus";
ALTER TABLE "Organization" DROP COLUMN "bulkOnboardingEnabled";
