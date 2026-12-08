-- Reverses 20270130090000_attendance_punches: removes the punch table, its two enums, its protection trigger and the company switch.
-- DESTRUCTIVE ONCE USED: every recorded punch time and correction is LOST. Nothing in pay, hours, attendance days, deployments or payroll ever read them.
-- Run it only on a database that is being rolled back as a whole, and after a backup if punch times have been recorded.
-- (The protection trigger blocks row deletes, so the table is dropped whole, which a trigger on rows does not stop.)

DROP TRIGGER wfp_attendance_punch_protected ON "AttendancePunch";
DROP FUNCTION wfp_attendance_punch_protect();
DROP TABLE "AttendancePunch";
DROP TYPE "PunchSource";
DROP TYPE "PunchKind";
ALTER TABLE "Organization" DROP COLUMN "punchTimesEnabled";
