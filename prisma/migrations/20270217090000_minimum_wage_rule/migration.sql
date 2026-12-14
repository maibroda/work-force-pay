-- Bulk onboarding 3b, slice 1b-B: the statutory minimum wage as a kind of rule in the bureau's library (docs/plans/minimum-wage-verified-gate.md).
-- Additive only: a new rule kind, two new tables, one new company setting that defaults to ON. Nothing reads any of it yet (the payroll gate asks for it only from slice 1b-C).

ALTER TYPE "RuleKind" ADD VALUE 'MINIMUM_WAGE';

ALTER TABLE "Organization" ADD COLUMN "minimumWageApplies" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "MinimumWageRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'Federal Republic of Nigeria',
    "monthlyAmount" DECIMAL(14,2) NOT NULL,
    "countedComponents" TEXT[],
    "componentsConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "categories" TEXT[],
    "exemptionsNote" TEXT NOT NULL DEFAULT '',
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdBy" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MinimumWageRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MinimumWageStateAmount" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "monthlyAmount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "MinimumWageStateAmount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MinimumWageRule_organizationId_version_key" ON "MinimumWageRule"("organizationId", "version");
CREATE INDEX "MinimumWageRule_organizationId_effectiveFrom_idx" ON "MinimumWageRule"("organizationId", "effectiveFrom");
CREATE UNIQUE INDEX "MinimumWageStateAmount_ruleId_state_key" ON "MinimumWageStateAmount"("ruleId", "state");

ALTER TABLE "MinimumWageRule" ADD CONSTRAINT "MinimumWageRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MinimumWageStateAmount" ADD CONSTRAINT "MinimumWageStateAmount_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "MinimumWageRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- the database refuses what the service already refuses: an amount that is not above zero, and a rule that ends before it starts
ALTER TABLE "MinimumWageRule" ADD CONSTRAINT "MinimumWageRule_amount_check" CHECK ("monthlyAmount" > 0);
ALTER TABLE "MinimumWageRule" ADD CONSTRAINT "MinimumWageRule_dates_check" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom");
ALTER TABLE "MinimumWageStateAmount" ADD CONSTRAINT "MinimumWageStateAmount_amount_check" CHECK ("monthlyAmount" > 0);
