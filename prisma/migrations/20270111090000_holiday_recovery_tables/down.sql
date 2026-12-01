-- Reverses 20270111090000_holiday_recovery_tables: removes the recovery cuts table, the notice date, the recovery switch columns and the two recovery statuses.
-- DESTRUCTIVE once recovery has been used: every recovery cut is LOST, and an adjustment that was recovering or recovered goes back to "approved" (so a later payroll could try to recover it again from nothing). The cuts already taken from pay stay in those payrolls' deductions.
-- Run it only on a database that is being rolled back as a whole, and after a backup if any recovery has been taken. Nothing that existed before is touched.

DROP TABLE "HolidayAdjustmentRecovery";
ALTER TABLE "HourlyPaySetting" DROP COLUMN "holidayRecoveryEnabled", DROP COLUMN "holidayRecoveryChangedBy", DROP COLUMN "holidayRecoveryChangedByUserId", DROP COLUMN "holidayRecoveryChangedAt", DROP COLUMN "holidayRecoveryReason";
ALTER TABLE "HolidayAdjustment" DROP COLUMN "noticeGivenOn";

UPDATE "HolidayAdjustment" SET "status" = 'APPROVED' WHERE "status" IN ('RECOVERING', 'RECOVERED');
ALTER TYPE "HolidayAdjustmentStatus" RENAME TO "HolidayAdjustmentStatus_old";
CREATE TYPE "HolidayAdjustmentStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'APPLIED');
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" TYPE "HolidayAdjustmentStatus" USING ("status"::text::"HolidayAdjustmentStatus");
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" SET DEFAULT 'PROPOSED';
DROP TYPE "HolidayAdjustmentStatus_old";
