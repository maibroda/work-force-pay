-- Bulk onboarding 3b-4, posting the guards (docs/plans/bulk-onboarding-3b4-guards-posting.md, section 4): ADDITIVE ONLY. No existing row of any employee, pay, bank, client, site, structure or batch record
-- is changed or removed. It adds: three batch statuses and two ledger kinds for the new posting step; columns on the batch for who posted the guards and how it went (the setup step keeps its own columns), and one
-- for the "Rotating" shift mapping; a per-company switch for posting the guards, OFF for every company; and a link from an employee change request to the onboarding batch it came from, empty for every
-- request that already exists, so the bank-approval rule can bar the uploader and the poster of that batch. Nothing in the application sets or reads any of it until the posting step ships, and that step
-- is behind the new switch (default OFF).
ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'STAFF_POSTING';
ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'STAFF_POST_FAILED';
ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'STAFF_POSTED';

ALTER TYPE "OnboardingPostedKind" ADD VALUE 'EMPLOYEE';
ALTER TYPE "OnboardingPostedKind" ADD VALUE 'DEPLOYMENT';

ALTER TABLE "OnboardingBatch"
  ADD COLUMN "shiftMapping" JSONB,
  ADD COLUMN "staffPostedBy" TEXT,
  ADD COLUMN "staffPostedByUserId" TEXT,
  ADD COLUMN "staffPostedAt" TIMESTAMP(3),
  ADD COLUMN "staffPostStartedAt" TIMESTAMP(3),
  ADD COLUMN "staffPostAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "staffPostSummary" JSONB,
  ADD COLUMN "staffPostError" TEXT;

ALTER TABLE "Organization" ADD COLUMN "onboardingStaffPostingEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EmployeeChangeRequest" ADD COLUMN "onboardingBatchId" TEXT;
ALTER TABLE "EmployeeChangeRequest" ADD CONSTRAINT "EmployeeChangeRequest_onboardingBatchId_fkey" FOREIGN KEY ("onboardingBatchId") REFERENCES "OnboardingBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "EmployeeChangeRequest_onboardingBatchId_idx" ON "EmployeeChangeRequest"("onboardingBatchId");
