-- Reverses 20270214090000_onboarding_status_and_proposal_expiry: removes the proposal end date and the ONBOARDING employee status.
-- DESTRUCTIVE ONCE USED: every proposal's end date is LOST (an adjustment that was set to expire would then have no end date once approved later; approved pay rates already made keep their
-- own end dates, because those are a different column). Take a backup first if any proposal carries an end date. Refuses to run while any employee is still ONBOARDING, because putting
-- them back to another status would silently change whether they are paid.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Employee" WHERE "status"::text = 'ONBOARDING') THEN
    RAISE EXCEPTION 'Some employees are still ONBOARDING. Activate or remove them first: setting them to another status here would change whether they are paid.';
  END IF;
END $$;

ALTER TABLE "PayRateProposal" DROP COLUMN "effectiveTo";

-- a value cannot be removed from a type: make the type again without it
ALTER TYPE "EmployeeStatus" RENAME TO "EmployeeStatus_old";
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED', 'ON_LEAVE', 'TERMINATED', 'RESIGNED', 'EXITED');
ALTER TABLE "Employee" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Employee" ALTER COLUMN "status" TYPE "EmployeeStatus" USING ("status"::text::"EmployeeStatus");
ALTER TABLE "Employee" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
DROP TYPE "EmployeeStatus_old";

COMMIT;
