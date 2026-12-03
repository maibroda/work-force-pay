-- CreateEnum
CREATE TYPE "AnalyticsAlertStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED');

-- CreateTable
CREATE TABLE "AnalyticsAlert" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "metricId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "value" DECIMAL(16,2) NOT NULL,
    "target" DECIMAL(16,2) NOT NULL,
    "status" "AnalyticsAlertStatus" NOT NULL DEFAULT 'OPEN',
    "ownerUserId" TEXT,
    "ownerName" TEXT,
    "dueOn" DATE,
    "note" TEXT,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "AnalyticsAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScorecardSnapshot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "frozenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "frozenBy" TEXT NOT NULL,
    "frozenByUserId" TEXT NOT NULL,

    CONSTRAINT "ScorecardSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnalyticsAlert_organizationId_status_idx" ON "AnalyticsAlert"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsAlert_organizationId_metricId_month_key" ON "AnalyticsAlert"("organizationId", "metricId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "ScorecardSnapshot_organizationId_month_key" ON "ScorecardSnapshot"("organizationId", "month");

-- AddForeignKey
ALTER TABLE "AnalyticsAlert" ADD CONSTRAINT "AnalyticsAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScorecardSnapshot" ADD CONSTRAINT "ScorecardSnapshot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

