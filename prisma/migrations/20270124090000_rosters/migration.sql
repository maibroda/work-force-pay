-- D3, slice 2: rosters. Four new tables (rotation patterns and their cells, rosters, roster entries) and two new types.
-- Additive only: no existing table or row is changed, and nothing reads these tables for pay, attendance, deployments or payroll. A roster is a plan only.
-- CreateEnum
CREATE TYPE "RosterStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'LOCKED');

-- CreateEnum
CREATE TYPE "RosterEntrySource" AS ENUM ('GENERATED', 'MANUAL', 'IMPORT');

-- CreateTable
CREATE TABLE "RosterRotation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cycleWeeks" INTEGER NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RosterRotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterRotationSlot" (
    "id" TEXT NOT NULL,
    "rotationId" TEXT NOT NULL,
    "week" INTEGER NOT NULL,
    "weekday" INTEGER NOT NULL,
    "shiftDefinitionId" TEXT,

    CONSTRAINT "RosterRotationSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Roster" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "beatId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "RosterStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "publishedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Roster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "shiftDefinitionId" TEXT,
    "source" "RosterEntrySource" NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RosterEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RosterRotation_organizationId_name_key" ON "RosterRotation"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "RosterRotationSlot_rotationId_week_weekday_key" ON "RosterRotationSlot"("rotationId", "week", "weekday");

-- CreateIndex
CREATE INDEX "Roster_organizationId_beatId_startDate_idx" ON "Roster"("organizationId", "beatId", "startDate");

-- CreateIndex
CREATE INDEX "Roster_organizationId_status_idx" ON "Roster"("organizationId", "status");

-- CreateIndex
CREATE INDEX "RosterEntry_organizationId_employeeId_date_idx" ON "RosterEntry"("organizationId", "employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "RosterEntry_rosterId_employeeId_date_key" ON "RosterEntry"("rosterId", "employeeId", "date");

-- AddForeignKey
ALTER TABLE "RosterRotation" ADD CONSTRAINT "RosterRotation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterRotationSlot" ADD CONSTRAINT "RosterRotationSlot_rotationId_fkey" FOREIGN KEY ("rotationId") REFERENCES "RosterRotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterRotationSlot" ADD CONSTRAINT "RosterRotationSlot_shiftDefinitionId_fkey" FOREIGN KEY ("shiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Roster" ADD CONSTRAINT "Roster_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Roster" ADD CONSTRAINT "Roster_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "Beat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_rosterId_fkey" FOREIGN KEY ("rosterId") REFERENCES "Roster"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_shiftDefinitionId_fkey" FOREIGN KEY ("shiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Range checks the application also makes, kept here so a bad row can never be stored.
ALTER TABLE "RosterRotation" ADD CONSTRAINT "RosterRotation_cycleWeeks_range" CHECK ("cycleWeeks" >= 1 AND "cycleWeeks" <= 8);
ALTER TABLE "RosterRotationSlot" ADD CONSTRAINT "RosterRotationSlot_week_range" CHECK ("week" >= 0 AND "week" <= 7);
ALTER TABLE "RosterRotationSlot" ADD CONSTRAINT "RosterRotationSlot_weekday_range" CHECK ("weekday" >= 0 AND "weekday" <= 6);
ALTER TABLE "Roster" ADD CONSTRAINT "Roster_dates_order" CHECK ("endDate" >= "startDate");
