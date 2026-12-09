-- Bulk onboarding, phase 2: staging and checking. Three new tables, two new types and one switch on Organization. ADDITIVE ONLY: no existing row or column is changed, and the switch defaults to OFF.
-- The batch holds counts and who/when (no name, NIN or account number); the uploaded workbook is in its own table, encrypted by the application with the document key; each problem found is one issue row.
-- Nothing is posted to pay, tax or any employee, client or site record by this phase.
-- CreateEnum
CREATE TYPE "OnboardingBatchStatus" AS ENUM ('CHECKING', 'HAS_ERRORS', 'READY', 'UNREADABLE', 'DISCARDED');

-- CreateEnum
CREATE TYPE "OnboardingIssueSeverity" AS ENUM ('ERROR', 'WARNING', 'INFO');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "bulkOnboardingEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "OnboardingBatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "templateVersion" TEXT,
    "schemaHash" TEXT,
    "modules" TEXT NOT NULL DEFAULT '',
    "status" "OnboardingBatchStatus" NOT NULL DEFAULT 'CHECKING',
    "summary" JSONB,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "issuesTruncated" BOOLEAN NOT NULL DEFAULT false,
    "overQuotaSites" INTEGER NOT NULL DEFAULT 0,
    "overQuotaGuards" INTEGER NOT NULL DEFAULT 0,
    "checkCount" INTEGER NOT NULL DEFAULT 0,
    "uploadedBy" TEXT NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkedAt" TIMESTAMP(3),
    "retainUntil" TIMESTAMP(3) NOT NULL,
    "discardedAt" TIMESTAMP(3),
    "discardedBy" TEXT,
    "discardedByUserId" TEXT,

    CONSTRAINT "OnboardingBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingBatchFile" (
    "batchId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "tag" BYTEA NOT NULL,

    CONSTRAINT "OnboardingBatchFile_pkey" PRIMARY KEY ("batchId")
);

-- CreateTable
CREATE TABLE "OnboardingIssue" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sheet" TEXT NOT NULL,
    "row" INTEGER NOT NULL,
    "field" TEXT,
    "column" TEXT,
    "severity" "OnboardingIssueSeverity" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,

    CONSTRAINT "OnboardingIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OnboardingBatch_organizationId_uploadedAt_idx" ON "OnboardingBatch"("organizationId", "uploadedAt");

-- CreateIndex
CREATE INDEX "OnboardingIssue_batchId_severity_sheet_row_idx" ON "OnboardingIssue"("batchId", "severity", "sheet", "row");

-- CreateIndex
CREATE INDEX "OnboardingIssue_organizationId_idx" ON "OnboardingIssue"("organizationId");

-- AddForeignKey
ALTER TABLE "OnboardingBatch" ADD CONSTRAINT "OnboardingBatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingBatchFile" ADD CONSTRAINT "OnboardingBatchFile_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "OnboardingBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "OnboardingBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The row of an issue is a workbook row (0 means the whole sheet or file), and a batch's counts are never negative.
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_row_check" CHECK ("row" >= 0);
ALTER TABLE "OnboardingBatch" ADD CONSTRAINT "OnboardingBatch_counts_check" CHECK ("fileSize" >= 0 AND "errorCount" >= 0 AND "warningCount" >= 0 AND "checkCount" >= 0);
