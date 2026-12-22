-- Reverses 20270222090000_minimum_wage_approver_grant: removes the record of named minimum wage approvers.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run while any record exists (who named whom, why and until when is the evidence of who could change a statutory requirement). Back them up and decide what to do with
-- them deliberately first; this script never deletes them.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "MinimumWageApproverGrant") THEN
    RAISE EXCEPTION 'Named minimum wage approvers are recorded. Back them up and remove them deliberately first: they are the record of who was allowed to switch off a statutory requirement.';
  END IF;
END $$;

DROP TABLE "MinimumWageApproverGrant";

COMMIT;
