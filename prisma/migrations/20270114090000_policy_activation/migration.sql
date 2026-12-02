-- Legal governance, piece G2 (docs/plans/legal-governance-plan.md): the activation gate. A production-company flag, the record of every attempt to switch hourly pay or the recovery on, and the right to approve one.
-- Nothing already stored is changed: the new column defaults to false for every company, so no company becomes a production company by this migration.

-- AlterEnum
ALTER TYPE "PolicyCapability" ADD VALUE 'APPROVE_ACTIVATION';

-- CreateEnum
CREATE TYPE "ActivationKind" AS ENUM ('HOURLY_PAY_ON', 'HOLIDAY_RECOVERY_ON');

-- CreateEnum
CREATE TYPE "ActivationStatus" AS ENUM ('REQUESTED', 'APPLIED', 'DECLINED', 'REFUSED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "isProduction" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "productionSetBy" TEXT,
ADD COLUMN "productionSetAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PolicyActivation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "ActivationKind" NOT NULL,
    "status" "ActivationStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gateAtRequest" JSONB NOT NULL,
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "gateAtDecision" JSONB,

    CONSTRAINT "PolicyActivation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PolicyActivation_organizationId_kind_status_idx" ON "PolicyActivation"("organizationId", "kind", "status");

-- AddForeignKey
ALTER TABLE "PolicyActivation" ADD CONSTRAINT "PolicyActivation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
