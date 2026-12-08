-- D3 follow-on: swaps, cover and 24-hour doubles on rosters, asked for by one person and approved by another. Two enums, one new table, one column on RosterEntry and one switch on Organization.
-- Additive only: no existing row is changed (the switch defaults to OFF, and no roster entry has a second shift). Nothing reads these for pay, attendance, deployments or payroll: only an approved exception changes the roster PLAN.
-- CreateEnum
CREATE TYPE "RosterExceptionKind" AS ENUM ('SWAP', 'COVER', 'DOUBLE');

-- CreateEnum
CREATE TYPE "RosterExceptionStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "rosterExceptionsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RosterEntry" ADD COLUMN     "extraShiftDefinitionId" TEXT;

-- CreateTable
CREATE TABLE "RosterException" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "kind" "RosterExceptionKind" NOT NULL,
    "status" "RosterExceptionStatus" NOT NULL DEFAULT 'REQUESTED',
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "otherEmployeeId" TEXT,
    "otherDate" DATE,
    "shiftDefinitionId" TEXT NOT NULL,
    "otherShiftDefinitionId" TEXT,
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "warningsSeen" JSONB,

    CONSTRAINT "RosterException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RosterException_organizationId_status_idx" ON "RosterException"("organizationId", "status");

-- CreateIndex
CREATE INDEX "RosterException_rosterId_idx" ON "RosterException"("rosterId");

-- CreateIndex
CREATE INDEX "RosterException_employeeId_idx" ON "RosterException"("employeeId");

-- CreateIndex
CREATE INDEX "RosterException_otherEmployeeId_idx" ON "RosterException"("otherEmployeeId");

-- CreateIndex
CREATE INDEX "RosterEntry_extraShiftDefinitionId_idx" ON "RosterEntry"("extraShiftDefinitionId");

-- AddForeignKey (a shift in use cannot be deleted, and a record of an exception cannot lose its people)
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_extraShiftDefinitionId_fkey" FOREIGN KEY ("extraShiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_rosterId_fkey" FOREIGN KEY ("rosterId") REFERENCES "Roster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_otherEmployeeId_fkey" FOREIGN KEY ("otherEmployeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_shiftDefinitionId_fkey" FOREIGN KEY ("shiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_otherShiftDefinitionId_fkey" FOREIGN KEY ("otherShiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A second shift needs a first shift, and is a different shift.
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_extra_shift_check" CHECK ("extraShiftDefinitionId" IS NULL OR ("shiftDefinitionId" IS NOT NULL AND "extraShiftDefinitionId" <> "shiftDefinitionId"));

-- A reason of 1 to 500 characters.
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_reason_check" CHECK (char_length(btrim("reason")) >= 1 AND char_length("reason") <= 500);

-- Each kind says what it needs and nothing else: a swap has another person, day and shift; a cover has another person only; a double has nobody else. Two different people for a swap or cover.
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_kind_check" CHECK (
  ("kind" = 'SWAP' AND "otherEmployeeId" IS NOT NULL AND "otherDate" IS NOT NULL AND "otherShiftDefinitionId" IS NOT NULL AND "otherEmployeeId" <> "employeeId")
  OR ("kind" = 'COVER' AND "otherEmployeeId" IS NOT NULL AND "otherDate" IS NULL AND "otherShiftDefinitionId" IS NULL AND "otherEmployeeId" <> "employeeId")
  OR ("kind" = 'DOUBLE' AND "otherEmployeeId" IS NULL AND "otherDate" IS NULL AND "otherShiftDefinitionId" IS NULL)
);

-- A request that has been decided or cancelled says who and when; one that has not, does not.
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_decision_check" CHECK (
  ("status" = 'REQUESTED' AND "decidedAt" IS NULL AND "decidedByUserId" IS NULL)
  OR ("status" <> 'REQUESTED' AND "decidedAt" IS NOT NULL AND "decidedBy" IS NOT NULL AND "decidedByUserId" IS NOT NULL)
);

-- Maker and checker: whoever asked for an exception can cancel it but can never approve or reject it.
ALTER TABLE "RosterException" ADD CONSTRAINT "RosterException_maker_checker_check" CHECK ("status" NOT IN ('APPROVED', 'REJECTED') OR "decidedByUserId" <> "requestedByUserId");
