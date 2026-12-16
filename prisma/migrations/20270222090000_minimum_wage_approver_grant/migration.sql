-- Named approver for the minimum wage setting, slice 1 (docs/plans/minimum-wage-named-approver.md; the founder chose option B on 2026-12-15): a named user of a company may approve switching the statutory
-- minimum wage requirement OFF although their role does not carry the right. Named by the owner of the company's register (the bureau, or the platform administrator for a stand-alone company), never by the
-- company itself. Additive only: one new table. Nothing in a payroll run reads it.

CREATE TABLE "MinimumWageApproverGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "grantedByOrganizationId" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsOn" DATE NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revokedBy" TEXT,
    "revokeReason" TEXT,

    CONSTRAINT "MinimumWageApproverGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MinimumWageApproverGrant_organizationId_userId_idx" ON "MinimumWageApproverGrant"("organizationId", "userId");

ALTER TABLE "MinimumWageApproverGrant" ADD CONSTRAINT "MinimumWageApproverGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MinimumWageApproverGrant" ADD CONSTRAINT "MinimumWageApproverGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- the database refuses what the service already refuses
-- a real reason for naming someone
ALTER TABLE "MinimumWageApproverGrant" ADD CONSTRAINT "MinimumWageApproverGrant_reason_check" CHECK (char_length(btrim("reason")) >= 20);
-- an end date that is not before the day it was granted and at most a year (365 days) after it
ALTER TABLE "MinimumWageApproverGrant" ADD CONSTRAINT "MinimumWageApproverGrant_ends_on_check" CHECK ("endsOn" >= "grantedAt"::date AND "endsOn" <= "grantedAt"::date + 365);
-- a revoke is complete or absent: when, by whom and a real reason
ALTER TABLE "MinimumWageApproverGrant" ADD CONSTRAINT "MinimumWageApproverGrant_revoke_check" CHECK (
  ("revokedAt" IS NULL AND "revokedByUserId" IS NULL AND "revokedBy" IS NULL AND "revokeReason" IS NULL)
  OR ("revokedAt" IS NOT NULL AND "revokedByUserId" IS NOT NULL AND "revokedBy" IS NOT NULL AND char_length(btrim("revokeReason")) >= 20)
);
