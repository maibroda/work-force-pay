-- HR analytics, piece A2 (docs/plans/hr-analytics-a2-explain-back.md): the 0 to 10 eNPS question, two more breakdowns for survey results (state of residence and deployed client site; still ONE per survey) and the survey action tracker.
-- Additive: two new enum values on existing types, four nullable columns, one new type and one new table. Nothing already stored is changed.

-- AlterEnum
ALTER TYPE "SurveyQuestionKind" ADD VALUE 'NPS';
ALTER TYPE "SurveyBreakdown" ADD VALUE 'STATE';
ALTER TYPE "SurveyBreakdown" ADD VALUE 'SITE';

-- AlterTable
ALTER TABLE "SurveyAccessCode" ADD COLUMN "stateCode" TEXT,
ADD COLUMN "siteId" TEXT;

-- AlterTable
ALTER TABLE "SurveyResponse" ADD COLUMN "stateCode" TEXT,
ADD COLUMN "siteId" TEXT;

-- CreateEnum
CREATE TYPE "SurveyActionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'DONE', 'DROPPED');

-- CreateTable
CREATE TABLE "SurveyAction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "status" "SurveyActionStatus" NOT NULL DEFAULT 'PLANNED',
    "outcome" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SurveyAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SurveyAction_organizationId_surveyId_idx" ON "SurveyAction"("organizationId", "surveyId");

-- CreateIndex
CREATE INDEX "SurveyAction_organizationId_status_idx" ON "SurveyAction"("organizationId", "status");

-- AddForeignKey
ALTER TABLE "SurveyAction" ADD CONSTRAINT "SurveyAction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SurveyAction" ADD CONSTRAINT "SurveyAction_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
