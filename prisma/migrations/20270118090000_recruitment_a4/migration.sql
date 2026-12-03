-- HR analytics, piece A4 (docs/plans/hr-analytics-a4-explain-back.md): recruitment. The 'accepted on' day on an offer, recruitment cost lines, and metric targets.
-- Additive: one new type, one nullable column on an existing table, two new tables. The only change to stored data is the backfill below, which fills the new column and changes nothing else.


-- CreateEnum
CREATE TYPE "RecruitmentCostCategory" AS ENUM ('AGENCY_FEE', 'JOB_ADVERT', 'ASSESSMENT', 'VETTING_CHECK', 'REFERRAL_BONUS', 'TRAVEL_RELOCATION', 'OTHER');

-- AlterTable
ALTER TABLE "JobOffer" ADD COLUMN     "acceptedOn" DATE;

-- CreateTable
CREATE TABLE "RecruitmentCostLine" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "category" "RecruitmentCostCategory" NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "incurredOn" DATE NOT NULL,
    "note" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "voidReason" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecruitmentCostLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MetricTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "metricId" TEXT NOT NULL,
    "value" DECIMAL(16,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "note" TEXT,
    "setBy" TEXT NOT NULL,
    "setByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetricTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecruitmentCostLine_organizationId_requisitionId_idx" ON "RecruitmentCostLine"("organizationId", "requisitionId");

-- CreateIndex
CREATE INDEX "RecruitmentCostLine_organizationId_incurredOn_idx" ON "RecruitmentCostLine"("organizationId", "incurredOn");

-- CreateIndex
CREATE INDEX "MetricTarget_organizationId_metricId_idx" ON "MetricTarget"("organizationId", "metricId");

-- CreateIndex
CREATE UNIQUE INDEX "MetricTarget_organizationId_metricId_effectiveFrom_key" ON "MetricTarget"("organizationId", "metricId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "RecruitmentCostLine" ADD CONSTRAINT "RecruitmentCostLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecruitmentCostLine" ADD CONSTRAINT "RecruitmentCostLine_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "JobRequisition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MetricTarget" ADD CONSTRAINT "MetricTarget_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: an offer already accepted gets, as its 'accepted on' day, the day its answer was recorded (the only date the system has for it).
UPDATE "JobOffer" SET "acceptedOn" = "respondedAt"::date WHERE "status" = 'ACCEPTED' AND "respondedAt" IS NOT NULL AND "acceptedOn" IS NULL;
