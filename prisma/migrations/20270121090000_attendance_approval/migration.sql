-- Attendance approval and correction history (core workflow audit gaps G1 and G2).
-- Adds only: two new types, two columns on Organization (the per-company switch, OFF by default, and the date it was switched on), five columns on WorkRegister
-- (approval status default NOT_REQUIRED, so every existing day keeps counting exactly as before, and who and when approved, and the recorder's user id), and one new table, AttendanceRevision.
-- No existing row is changed or removed.

-- CreateEnum
CREATE TYPE "AttendanceApproval" AS ENUM ('NOT_REQUIRED', 'WAITING', 'APPROVED');

-- CreateEnum
CREATE TYPE "AttendanceRevisionKind" AS ENUM ('CORRECTION', 'APPROVED', 'UNAPPROVED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "attendanceApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "attendanceApprovalFrom" DATE;

-- AlterTable
ALTER TABLE "WorkRegister" ADD COLUMN "approvalStatus" "AttendanceApproval" NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN "approvedAt" TIMESTAMP(3),
ADD COLUMN "approvedBy" TEXT,
ADD COLUMN "approvedByUserId" TEXT,
ADD COLUMN "recordedByUserId" TEXT;

-- CreateTable
CREATE TABLE "AttendanceRevision" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workRegisterId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" "AttendanceRevisionKind" NOT NULL,
    "reason" TEXT,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "changedBy" TEXT NOT NULL,
    "changedByUserId" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkRegister_organizationId_approvalStatus_date_idx" ON "WorkRegister"("organizationId", "approvalStatus", "date");

-- CreateIndex
CREATE INDEX "AttendanceRevision_organizationId_workRegisterId_idx" ON "AttendanceRevision"("organizationId", "workRegisterId");

-- CreateIndex
CREATE INDEX "AttendanceRevision_organizationId_employeeId_date_idx" ON "AttendanceRevision"("organizationId", "employeeId", "date");

-- AddForeignKey
ALTER TABLE "AttendanceRevision" ADD CONSTRAINT "AttendanceRevision_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The history is the evidence of what a day originally said: no application role, and no one with the database login, can change or delete a row of it
-- (it is deliberately not linked to WorkRegister, so removing a day, for example when an approved leave is cancelled, never touches its history).
CREATE FUNCTION wfp_attendance_revision_protect() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The attendance history is kept for the record and cannot be changed or deleted.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER wfp_attendance_revision_protected
  BEFORE UPDATE OR DELETE ON "AttendanceRevision"
  FOR EACH ROW EXECUTE FUNCTION wfp_attendance_revision_protect();
