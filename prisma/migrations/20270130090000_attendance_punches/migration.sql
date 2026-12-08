-- D4, slice 1: punch times (when a person arrived at and left a site). Two enums, one new append-only table and one switch on Organization.
-- Additive only: no existing row is changed, and the switch defaults to OFF. Nothing reads these for hours, pay, attendance days, deployments or payroll (display only). No location is stored.
-- CreateEnum
CREATE TYPE "PunchKind" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('SUPERVISOR', 'SHARED_DEVICE');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "punchTimesEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AttendancePunch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "beatId" TEXT NOT NULL,
    "kind" "PunchKind" NOT NULL,
    "punchedAt" TIMESTAMP(3) NOT NULL,
    "localDate" DATE NOT NULL,
    "serverAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deviceAt" TIMESTAMP(3),
    "clockSkewed" BOOLEAN NOT NULL DEFAULT false,
    "source" "PunchSource" NOT NULL,
    "recordedBy" TEXT NOT NULL,
    "recordedByUserId" TEXT NOT NULL,
    "supersedesId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendancePunch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (a punch can be replaced by a correction only once)
CREATE UNIQUE INDEX "AttendancePunch_supersedesId_key" ON "AttendancePunch"("supersedesId");

-- CreateIndex
CREATE INDEX "AttendancePunch_organizationId_localDate_idx" ON "AttendancePunch"("organizationId", "localDate");

-- CreateIndex
CREATE INDEX "AttendancePunch_organizationId_employeeId_localDate_idx" ON "AttendancePunch"("organizationId", "employeeId", "localDate");

-- CreateIndex
CREATE INDEX "AttendancePunch_organizationId_beatId_localDate_idx" ON "AttendancePunch"("organizationId", "beatId", "localDate");

-- AddForeignKey (a record of a punch cannot lose its company, person, site or the punch it corrected)
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "Beat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "AttendancePunch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A punch is on a whole minute.
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_whole_minute_check" CHECK (date_trunc('minute', "punchedAt") = "punchedAt");

-- A correction (it supersedes another punch) has a reason of 1 to 500 characters; an original punch has none; nothing supersedes itself.
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_reason_check" CHECK (
  ("supersedesId" IS NULL AND "reason" IS NULL)
  OR ("supersedesId" IS NOT NULL AND "supersedesId" <> "id" AND "reason" IS NOT NULL AND char_length(btrim("reason")) BETWEEN 1 AND 500)
);

-- A skew flag needs a device time to have been compared.
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_skew_check" CHECK ("clockSkewed" = false OR "deviceAt" IS NOT NULL);

-- Append-only: no application role can change or remove a punch, so a correction can only ever be a new row (as for AttendanceRevision).
CREATE FUNCTION wfp_attendance_punch_protect() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Punch times are kept for the record and cannot be changed or deleted. Record a correction instead.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER wfp_attendance_punch_protected
  BEFORE UPDATE OR DELETE ON "AttendancePunch"
  FOR EACH ROW EXECUTE FUNCTION wfp_attendance_punch_protect();
