-- Reverses 20270201090000_attendance_period_lock: removes the lock table, its protection trigger and the company switch.
-- DESTRUCTIVE ONCE USED: every lock and release (who locked a client's month, who released it and why) is LOST, and the months it protected become editable again.
-- Nothing in pay, hours, invoices or payroll ever read these in slice 2. Run it only on a database that is being rolled back as a whole, and after a backup if locks have been made.
-- (The protection trigger blocks row deletes, so the table is dropped whole, which a trigger on rows does not stop.)

DROP TRIGGER wfp_attendance_lock_protected ON "AttendancePeriodLock";
DROP FUNCTION wfp_attendance_lock_protect();
DROP TABLE "AttendancePeriodLock";
ALTER TABLE "Organization" DROP COLUMN "attendanceLockEnabled";
