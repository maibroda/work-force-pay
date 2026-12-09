-- Bulk onboarding, phase 3a: posting the setup sheets (clients, contracts, sites, quota, salary structures). ADDITIVE ONLY: three values on an existing status type, eight new columns on OnboardingBatch
-- (all empty or zero for every existing row), two new tables (the ledger of what posting did, and the site quota) and three new types. No existing row of any pay, tax, client, site, employee or structure table is changed.
-- The ledger holds record ids and the file's own keys (client codes, site codes), never a name, NIN or account number. Posting itself is done by the application, by a second person, behind the company switch (OFF by default).
-- CreateEnum
CREATE TYPE "OnboardingPostedKind" AS ENUM ('UNIT', 'CLIENT', 'CONTRACT', 'SITE', 'QUOTA', 'STRUCTURE_PARENT', 'STRUCTURE');

-- CreateEnum
CREATE TYPE "OnboardingPostOutcome" AS ENUM ('CREATED', 'EXISTS');

-- CreateEnum
CREATE TYPE "SiteQuotaShift" AS ENUM ('ANY', 'DAY', 'NIGHT', 'ROTATING');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'POSTING';
ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'POST_FAILED';
ALTER TYPE "OnboardingBatchStatus" ADD VALUE 'SETUP_POSTED';

-- AlterTable
ALTER TABLE "OnboardingBatch" ADD COLUMN     "plan" JSONB,
ADD COLUMN     "postAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "postError" TEXT,
ADD COLUMN     "postSummary" JSONB,
ADD COLUMN     "postStartedAt" TIMESTAMP(3),
ADD COLUMN     "postedAt" TIMESTAMP(3),
ADD COLUMN     "postedBy" TEXT,
ADD COLUMN     "postedByUserId" TEXT;

-- CreateTable
CREATE TABLE "OnboardingPostedItem" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "OnboardingPostedKind" NOT NULL,
    "naturalKey" TEXT NOT NULL,
    "entityId" TEXT,
    "outcome" "OnboardingPostOutcome" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingPostedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteQuota" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "beatId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "shift" "SiteQuotaShift" NOT NULL DEFAULT 'ANY',
    "headcount" INTEGER NOT NULL,
    "hoursPerWeek" DECIMAL(6,2),
    "onboardingBatchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteQuota_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OnboardingPostedItem_organizationId_idx" ON "OnboardingPostedItem"("organizationId");

-- CreateIndex
CREATE INDEX "OnboardingPostedItem_kind_entityId_idx" ON "OnboardingPostedItem"("kind", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingPostedItem_batchId_kind_naturalKey_key" ON "OnboardingPostedItem"("batchId", "kind", "naturalKey");

-- CreateIndex
CREATE INDEX "SiteQuota_organizationId_idx" ON "SiteQuota"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "SiteQuota_beatId_categoryId_shift_key" ON "SiteQuota"("beatId", "categoryId", "shift");

-- AddForeignKey
ALTER TABLE "OnboardingPostedItem" ADD CONSTRAINT "OnboardingPostedItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "OnboardingBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingPostedItem" ADD CONSTRAINT "OnboardingPostedItem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteQuota" ADD CONSTRAINT "SiteQuota_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteQuota" ADD CONSTRAINT "SiteQuota_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "Beat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteQuota" ADD CONSTRAINT "SiteQuota_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "EmployeeCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sanity checks the schema language cannot express.
ALTER TABLE "SiteQuota" ADD CONSTRAINT "SiteQuota_counts_check" CHECK ("headcount" >= 0 AND ("hoursPerWeek" IS NULL OR "hoursPerWeek" > 0));
ALTER TABLE "OnboardingBatch" ADD CONSTRAINT "OnboardingBatch_post_check" CHECK ("postAttempts" >= 0);
