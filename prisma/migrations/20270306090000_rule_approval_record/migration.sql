-- The approval record for statutory rules (docs/plans/rule-approval-record.md): the NHF rate can be put forward and signed like the other rules, and every release
-- records the jurisdiction and the employee category. No existing row is changed and nothing is marked as signed.

ALTER TYPE "RuleKind" ADD VALUE 'NHF';

ALTER TABLE "RuleRelease" ADD COLUMN "jurisdiction" TEXT;
ALTER TABLE "RuleRelease" ADD COLUMN "category" TEXT;
