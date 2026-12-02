-- Reverses 20270116090000_compliance_finding_followup: removes the policy reference, the "what to do" line, the owner and the follow-up from payroll findings.
-- DESTRUCTIVE once it has been used: every owner, follow-up status and note recorded on a compliance finding is LOST (the findings themselves, their messages, overrides and explanations stay; the audit log keeps the ids and the statuses).
-- Run it only on a database that is being rolled back as a whole, after a backup if any finding has been followed up.

DROP INDEX "PayrollValidationIssue_organizationId_policyRef_idx";
ALTER TABLE "PayrollValidationIssue" DROP COLUMN "followUpAt", DROP COLUMN "followUpByUserId", DROP COLUMN "followUpBy", DROP COLUMN "followUpNote", DROP COLUMN "followUp", DROP COLUMN "assignedAt", DROP COLUMN "assignedToUserId", DROP COLUMN "assignedTo", DROP COLUMN "recommendedAction", DROP COLUMN "policyRef";
DROP TYPE "FindingFollowUp";
