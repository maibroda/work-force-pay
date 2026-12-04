-- Reverses 20270121090000_attendance_approval: removes the attendance approval columns, the history table and its protection.
-- DESTRUCTIVE ONCE USED: every approval (who approved which day, and when), the recorder's user id on each day, the company switch and every attendance history row (the originals of corrected days) are LOST.
-- Nothing that existed before the migration is touched (it only added columns and a table), and pay figures never depended on these columns, except that a payroll could not be approved while a day was waiting.
-- Run this only on a database that is being rolled back as a whole, and after a backup if any attendance has been approved or corrected since the switch was turned on.

DROP TRIGGER IF EXISTS wfp_attendance_revision_protected ON "AttendanceRevision";
DROP FUNCTION IF EXISTS wfp_attendance_revision_protect();

DROP TABLE "AttendanceRevision";

DROP INDEX "WorkRegister_organizationId_approvalStatus_date_idx";
ALTER TABLE "WorkRegister" DROP COLUMN "approvalStatus", DROP COLUMN "approvedAt", DROP COLUMN "approvedBy", DROP COLUMN "approvedByUserId", DROP COLUMN "recordedByUserId";

ALTER TABLE "Organization" DROP COLUMN "attendanceApprovalRequired", DROP COLUMN "attendanceApprovalFrom";

DROP TYPE "AttendanceRevisionKind";
DROP TYPE "AttendanceApproval";
