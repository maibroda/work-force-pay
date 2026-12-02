-- Reverses 20270114090000_policy_activation: removes the production-company flag, the record of activation attempts, and the right to approve an activation.
-- DESTRUCTIVE once it has been used: every activation request, refusal and decision is LOST (the audit log keeps the ids), every grant of the right to approve an activation is deleted, and a company a super administrator marked as production is no longer marked
-- (so the gate stops guarding it, unless it is a bureau client with an ACTIVE engagement). Run it only on a database that is being rolled back as a whole, after a backup if any activation has been recorded. A switch that was already turned on stays on.

DROP TABLE "PolicyActivation";
ALTER TABLE "Organization" DROP COLUMN "productionSetAt", DROP COLUMN "productionSetBy", DROP COLUMN "isProduction";
DROP TYPE "ActivationStatus";
DROP TYPE "ActivationKind";

-- an enum value cannot be removed: make the type again without it (the grants that used it are deleted first)
DELETE FROM "UserPolicyGrant" WHERE "capability" = 'APPROVE_ACTIVATION';
ALTER TYPE "PolicyCapability" RENAME TO "PolicyCapability_old";
CREATE TYPE "PolicyCapability" AS ENUM ('RECORD_REVIEW');
ALTER TABLE "UserPolicyGrant" ALTER COLUMN "capability" TYPE "PolicyCapability" USING ("capability"::text::"PolicyCapability");
DROP TYPE "PolicyCapability_old";
