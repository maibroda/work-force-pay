-- Legal governance, piece G4 (docs/plans/legal-governance-g4-explain-back.md): a compliance finding in a payroll carries the policy it is about, a plain "what to do" line, an owner and a follow-up status (tracking only).
-- Nullable columns and one new type. Nothing already stored is changed: every earlier finding keeps NULL in all of them.

-- CreateEnum
CREATE TYPE "FindingFollowUp" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_FOR_ADVICE', 'ACTION_TAKEN');

-- AlterTable
ALTER TABLE "PayrollValidationIssue" ADD COLUMN "policyRef" TEXT,
ADD COLUMN "recommendedAction" TEXT,
ADD COLUMN "assignedTo" TEXT,
ADD COLUMN "assignedToUserId" TEXT,
ADD COLUMN "assignedAt" TIMESTAMP(3),
ADD COLUMN "followUp" "FindingFollowUp",
ADD COLUMN "followUpNote" TEXT,
ADD COLUMN "followUpBy" TEXT,
ADD COLUMN "followUpByUserId" TEXT,
ADD COLUMN "followUpAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "PayrollValidationIssue_organizationId_policyRef_idx" ON "PayrollValidationIssue"("organizationId", "policyRef");
