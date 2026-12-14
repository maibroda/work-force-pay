-- Bulk onboarding 3b, slice 1b-D1: the record of changes to a company's "the statutory minimum wage applies" setting, and the second-person flow behind it
-- (docs/plans/minimum-wage-1b-d-screens.md). Additive only: one new enum and one new table. Nothing reads the setting yet (the payroll gate asks for the minimum wage only from slice 1b-C).

CREATE TYPE "MinimumWageChangeStatus" AS ENUM ('REQUESTED', 'APPLIED', 'DECLINED');

CREATE TABLE "MinimumWageSettingChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestedApplies" BOOLEAN NOT NULL,
    "status" "MinimumWageChangeStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,

    CONSTRAINT "MinimumWageSettingChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MinimumWageSettingChange_organizationId_status_idx" ON "MinimumWageSettingChange"("organizationId", "status");

ALTER TABLE "MinimumWageSettingChange" ADD CONSTRAINT "MinimumWageSettingChange_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- the database refuses what the service already refuses
-- a real reason on the request, and on every decision
ALTER TABLE "MinimumWageSettingChange" ADD CONSTRAINT "MinimumWageSettingChange_reason_check" CHECK (char_length(btrim("reason")) >= 20);
ALTER TABLE "MinimumWageSettingChange" ADD CONSTRAINT "MinimumWageSettingChange_decision_check" CHECK (
  ("status" = 'REQUESTED' AND "decidedBy" IS NULL AND "decidedByUserId" IS NULL AND "decidedAt" IS NULL AND "decisionReason" IS NULL)
  OR ("status" <> 'REQUESTED' AND "decidedBy" IS NOT NULL AND "decidedByUserId" IS NOT NULL AND "decidedAt" IS NOT NULL AND char_length(btrim("decisionReason")) >= 20)
);
-- the person who asked to switch the requirement OFF cannot be the person who decides it (switching back ON is direct and is its own decision)
ALTER TABLE "MinimumWageSettingChange" ADD CONSTRAINT "MinimumWageSettingChange_second_person_check" CHECK ("requestedApplies" = true OR "decidedByUserId" IS NULL OR "decidedByUserId" <> "requestedByUserId");
-- one request waits at a time for a company
CREATE UNIQUE INDEX "MinimumWageSettingChange_one_open_per_company" ON "MinimumWageSettingChange"("organizationId") WHERE "status" = 'REQUESTED';
