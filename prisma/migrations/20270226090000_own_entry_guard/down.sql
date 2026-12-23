-- Reverses 20270226090000_own_entry_guard. Only what it added is dropped. It refuses while any row is flagged as approved by the only person who could: that flag and its reason are the
-- record of an exception to a control, and are copied out (and this stop removed by hand) before rolling back.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Overtime" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "Deduction" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "OtherEarning" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "Arrears" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "StaffMovement" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "ExitRecord" WHERE "approvedSingleHolder")
     OR EXISTS (SELECT 1 FROM "LeaveRequest" WHERE "approvedSingleHolder") THEN
    RAISE EXCEPTION 'Rows approved by the only person who could are recorded: keep a copy before rolling back.';
  END IF;
END $$;

ALTER TABLE "Overtime" DROP CONSTRAINT "Overtime_own_entry_check";
ALTER TABLE "Deduction" DROP CONSTRAINT "Deduction_own_entry_check";
ALTER TABLE "OtherEarning" DROP CONSTRAINT "OtherEarning_own_entry_check";
ALTER TABLE "Arrears" DROP CONSTRAINT "Arrears_own_entry_check";
ALTER TABLE "StaffMovement" DROP CONSTRAINT "StaffMovement_own_entry_check";
ALTER TABLE "ExitRecord" DROP CONSTRAINT "ExitRecord_own_entry_check";
ALTER TABLE "LeaveRequest" DROP CONSTRAINT "LeaveRequest_own_entry_check";
ALTER TABLE "Overtime" DROP COLUMN "createdByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "Deduction" DROP COLUMN "requestedByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "OtherEarning" DROP COLUMN "createdBy", DROP COLUMN "createdByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "Arrears" DROP COLUMN "requestedByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "StaffMovement" DROP COLUMN "requestedByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "ExitRecord" DROP COLUMN "initiatedByUserId", DROP COLUMN "approvedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";
ALTER TABLE "LeaveRequest" DROP COLUMN "requestedByUserId", DROP COLUMN "approvedSingleHolder", DROP COLUMN "approvedSingleReason";

COMMIT;
