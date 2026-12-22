-- Reverses 20270203090000_bulk_onboarding_posting: removes the ledger and the site quota tables, the three new types, the eight new columns and the three new status values.
-- DESTRUCTIVE ONCE USED: the ledger (the list of what each posting made, which a roll-back would need) and every site quota row are LOST. The clients, contracts, sites and salary structures that a posting made are NOT removed
-- (they are ordinary records now); only the memory of which batch made them goes. Run it only on a database that is being rolled back as a whole, and after a backup if anything has been posted.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "OnboardingBatch" WHERE "status" IN ('POSTING', 'POST_FAILED', 'SETUP_POSTED')) THEN
    RAISE EXCEPTION 'Some onboarding batches are POSTING, POST_FAILED or SETUP_POSTED. Setting them back would hide that records were posted. Stop and decide what to do with those batches first.';
  END IF;
END $$;

DROP TABLE "SiteQuota";
DROP TABLE "OnboardingPostedItem";
DROP TYPE "SiteQuotaShift";
DROP TYPE "OnboardingPostOutcome";
DROP TYPE "OnboardingPostedKind";
ALTER TABLE "OnboardingBatch" DROP CONSTRAINT "OnboardingBatch_post_check";
ALTER TABLE "OnboardingBatch" DROP COLUMN "plan", DROP COLUMN "postAttempts", DROP COLUMN "postError", DROP COLUMN "postStartedAt", DROP COLUMN "postSummary", DROP COLUMN "postedAt", DROP COLUMN "postedBy", DROP COLUMN "postedByUserId";

-- a value cannot be removed from a type: make the type again without the three
ALTER TYPE "OnboardingBatchStatus" RENAME TO "OnboardingBatchStatus_old";
CREATE TYPE "OnboardingBatchStatus" AS ENUM ('CHECKING', 'HAS_ERRORS', 'READY', 'UNREADABLE', 'DISCARDED');
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" TYPE "OnboardingBatchStatus" USING ("status"::text::"OnboardingBatchStatus");
ALTER TABLE "OnboardingBatch" ALTER COLUMN "status" SET DEFAULT 'CHECKING';
DROP TYPE "OnboardingBatchStatus_old";

COMMIT;
