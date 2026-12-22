-- Reverses 20270218090000_minimum_wage_setting_change: removes the record of changes to the minimum wage setting.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run while any record exists (who asked, who approved, and why are the evidence of a change to a statutory requirement). Back them up and decide what to do with them first;
-- this script never deletes them.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "MinimumWageSettingChange") THEN
    RAISE EXCEPTION 'Minimum wage setting changes are recorded. Back them up and remove them deliberately first: they are the record of who changed a statutory requirement and why.';
  END IF;
END $$;

DROP TABLE "MinimumWageSettingChange";
DROP TYPE "MinimumWageChangeStatus";

COMMIT;
