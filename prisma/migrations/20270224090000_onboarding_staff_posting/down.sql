-- Reverses 20270224090000_onboarding_staff_posting: removes the guards-posting columns, the switch, the change-request link, the three batch statuses and the two ledger kinds.
-- DESTRUCTIVE ONCE USED: the shift mapping, the staff posting summary and the link between a bank change request and its batch are LOST. Take a verified backup first if the step has been used.
-- It REFUSES TO RUN while any batch is in a guards-posting status, while any ledger row records an employee or a deployment made by a batch, or while any change request is linked to a batch:
-- putting those back to another state would silently change what the company's records say about who was posted and who may approve their bank details.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "OnboardingBatch" WHERE "status"::text IN ('STAFF_POSTING', 'STAFF_POST_FAILED', 'STAFF_POSTED')) THEN
    RAISE EXCEPTION 'Some onboarding batches are in a guards-posting status. Nothing was changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM "OnboardingPostedItem" WHERE "kind"::text IN ('EMPLOYEE', 'DEPLOYMENT')) THEN
    RAISE EXCEPTION 'Some employees or deployments were made by a batch (ledger rows exist). Nothing was changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM "EmployeeChangeRequest" WHERE "onboardingBatchId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Some change requests are linked to an onboarding batch. Nothing was changed.';
  END IF;
END $$;

DROP INDEX "EmployeeChangeRequest_onboardingBatchId_idx";
ALTER TABLE "EmployeeChangeRequest" DROP CONSTRAINT "EmployeeChangeRequest_onboardingBatchId_fkey";
ALTER TABLE "EmployeeChangeRequest" DROP COLUMN "onboardingBatchId";

ALTER TABLE "Organization" DROP COLUMN "onboardingStaffPostingEnabled";

ALTER TABLE "OnboardingBatch"
  DROP COLUMN "shiftMapping",
  DROP COLUMN "staffPostedBy",
  DROP COLUMN "staffPostedByUserId",
  DROP COLUMN "staffPostedAt",
  DROP COLUMN "staffPostStartedAt",
  DROP COLUMN "staffPostAttempts",
  DROP COLUMN "staffPostSummary",
  DROP COLUMN "staffPostError";

-- a value cannot be removed from a type: make each type again without the new values
ALTER TYPE "OnboardingPostedKind" RENAME TO "OnboardingPostedKind_old";
CREATE TYPE "OnboardingPostedKind" AS ENUM ('UNIT', 'CLIENT', 'CONTRACT', 'SITE', 'QUOTA', 'STRUCTURE_PARENT', 'STRUCTURE');
ALTER TABLE "OnboardingPostedItem" ALTER COLUMN "kind" TYPE "OnboardingPostedKind" USING ("kind"::text::"OnboardingPostedKind");
DROP TYPE "OnboardingPostedKind_old";

ALTER TYPE "OnboardingBatchStatus" RENAME TO "OnboardingBatchStatus_old";
CREATE TYPE "OnboardingBatchStatus" AS ENUM ('CHECKING', 'HAS_ERRORS', 'READY', 'POSTING', 'POST_FAILED', 'SETUP_POSTED', 'UNREADABLE', 'DISCARDED');
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" TYPE "OnboardingBatchStatus" USING ("status"::text::"OnboardingBatchStatus");
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" SET DEFAULT 'CHECKING';
DROP TYPE "OnboardingBatchStatus_old";

COMMIT;
