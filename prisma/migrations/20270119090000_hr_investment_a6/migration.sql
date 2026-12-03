-- HR analytics, piece A6 (docs/plans/hr-analytics-a6-explain-back.md): workforce cost and HR investment. Company-wide benefit cost lines and HR initiatives.
-- Purely additive: two new types and two new tables. No existing table or row is changed.

-- CreateEnum
CREATE TYPE "HrBenefitCategory" AS ENUM ('HEALTH_COVER', 'GROUP_LIFE', 'WELFARE_SUPPORT', 'WELLNESS', 'STAFF_EVENTS', 'OTHER');

-- CreateEnum
CREATE TYPE "HrInitiativeStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "HrBenefitCostLine" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "category" "HrBenefitCategory" NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "incurredOn" DATE NOT NULL,
    "note" TEXT,
    "initiativeId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "voidReason" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrBenefitCostLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrInitiative" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" TEXT,
    "metricId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "baselineMonth" TEXT NOT NULL,
    "baselineValue" DECIMAL(16,2),
    "targetValue" DECIMAL(16,2) NOT NULL,
    "status" "HrInitiativeStatus" NOT NULL DEFAULT 'ACTIVE',
    "closedOn" DATE,
    "closedBy" TEXT,
    "closeNote" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrInitiative_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HrBenefitCostLine_organizationId_incurredOn_idx" ON "HrBenefitCostLine"("organizationId", "incurredOn");

-- CreateIndex
CREATE INDEX "HrBenefitCostLine_organizationId_initiativeId_idx" ON "HrBenefitCostLine"("organizationId", "initiativeId");

-- CreateIndex
CREATE INDEX "HrInitiative_organizationId_status_idx" ON "HrInitiative"("organizationId", "status");

-- AddForeignKey
ALTER TABLE "HrBenefitCostLine" ADD CONSTRAINT "HrBenefitCostLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HrBenefitCostLine" ADD CONSTRAINT "HrBenefitCostLine_initiativeId_fkey" FOREIGN KEY ("initiativeId") REFERENCES "HrInitiative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HrInitiative" ADD CONSTRAINT "HrInitiative_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

