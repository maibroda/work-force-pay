-- D3, slice 3b: what a site needs on each shift each weekday (headcount), for the coverage warnings on rosters. One new table.
-- Additive only: no existing table or row is changed. A site with no rows here has no coverage warnings.
-- Nothing reads this table for pay, attendance, deployments or payroll; it only feeds warnings on rosters, which never block anything.
-- CreateTable
CREATE TABLE "BeatShiftRequirement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "beatId" TEXT NOT NULL,
    "shiftDefinitionId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "requiredCount" INTEGER NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BeatShiftRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BeatShiftRequirement_organizationId_idx" ON "BeatShiftRequirement"("organizationId");

-- CreateIndex
CREATE INDEX "BeatShiftRequirement_shiftDefinitionId_idx" ON "BeatShiftRequirement"("shiftDefinitionId");

-- CreateIndex
CREATE UNIQUE INDEX "BeatShiftRequirement_beatId_shiftDefinitionId_weekday_key" ON "BeatShiftRequirement"("beatId", "shiftDefinitionId", "weekday");

-- AddForeignKey
ALTER TABLE "BeatShiftRequirement" ADD CONSTRAINT "BeatShiftRequirement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BeatShiftRequirement" ADD CONSTRAINT "BeatShiftRequirement_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "Beat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BeatShiftRequirement" ADD CONSTRAINT "BeatShiftRequirement_shiftDefinitionId_fkey" FOREIGN KEY ("shiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A weekday is 0 (Monday) to 6 (Sunday); a requirement is a whole number of people from 1 (a zero is simply not stored).
ALTER TABLE "BeatShiftRequirement" ADD CONSTRAINT "BeatShiftRequirement_weekday_check" CHECK ("weekday" >= 0 AND "weekday" <= 6);
ALTER TABLE "BeatShiftRequirement" ADD CONSTRAINT "BeatShiftRequirement_requiredCount_check" CHECK ("requiredCount" >= 1 AND "requiredCount" <= 500);
