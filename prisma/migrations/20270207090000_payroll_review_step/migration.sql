-- Payroll governance step 1: the review step.
-- Additive only: three new run statuses, who reviewed a run and when, whether it was a self-review, and a per-company switch.
-- Nothing existing is rewritten: every existing run keeps its status, and every existing company keeps today's flow (the switch is OFF).

-- IF NOT EXISTS so the script can be run again after down.sql (which cannot remove an enum value).
-- The new statuses sit in their lifecycle positions (not appended at the end), so anything that sorts by status stays in order.
-- Reviewed: after Calculated, before the run is submitted for approval. Reconciled and Archived: after Paid. No run is moved to any of them by this migration.
ALTER TYPE "RunStatus" ADD VALUE IF NOT EXISTS 'REVIEWED' AFTER 'CALCULATED';
ALTER TYPE "RunStatus" ADD VALUE IF NOT EXISTS 'RECONCILED' AFTER 'PAID';
ALTER TYPE "RunStatus" ADD VALUE IF NOT EXISTS 'ARCHIVED' AFTER 'RECONCILED';

-- Who reviewed the payroll and when (empty until a run is reviewed), and whether the preparer reviewed their own run
-- (allowed only for a small company; the rule that sets it comes in a later step, so it is always false for now).
ALTER TABLE "PayrollRun"
  ADD COLUMN "reviewedBy" TEXT,
  ADD COLUMN "reviewedByUserId" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "selfReviewed" BOOLEAN NOT NULL DEFAULT false;

-- Whether a payroll must be reviewed before it can be submitted for approval. OFF for every existing company, so nothing changes for them;
-- only the platform administrator can change it (a company administrator cannot switch it off).
ALTER TABLE "Organization" ADD COLUMN "payrollReviewRequired" BOOLEAN NOT NULL DEFAULT false;
