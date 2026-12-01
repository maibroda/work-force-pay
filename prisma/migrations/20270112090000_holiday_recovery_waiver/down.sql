-- Reverses 20270112090000_holiday_recovery_waiver: removes the waiver columns, the link from a settlement line to a holiday adjustment, and the "waived" status.
-- DESTRUCTIVE once it has been used: the record of every waiver (who, when, how much, why) is LOST (the audit log keeps the ids and numbers), a waived adjustment goes back to "approved" (so a later payroll could try to recover its balance again), and the link between a settlement line and its adjustment is lost.
-- Run it only on a database that is being rolled back as a whole, and after a backup if any waiver or settlement hand-off exists. Nothing that existed before is touched.

ALTER TABLE "ExitSettlementLine" DROP COLUMN "holidayAdjustmentId";
ALTER TABLE "HolidayAdjustment" DROP COLUMN "waivedBy", DROP COLUMN "waivedByUserId", DROP COLUMN "waivedAt", DROP COLUMN "waivedAmount", DROP COLUMN "waiveNote";

UPDATE "HolidayAdjustment" SET "status" = 'APPROVED' WHERE "status" = 'WAIVED';
ALTER TYPE "HolidayAdjustmentStatus" RENAME TO "HolidayAdjustmentStatus_old";
CREATE TYPE "HolidayAdjustmentStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'APPLIED', 'RECOVERING', 'RECOVERED');
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" TYPE "HolidayAdjustmentStatus" USING ("status"::text::"HolidayAdjustmentStatus");
ALTER TABLE "HolidayAdjustment" ALTER COLUMN "status" SET DEFAULT 'PROPOSED';
DROP TYPE "HolidayAdjustmentStatus_old";
