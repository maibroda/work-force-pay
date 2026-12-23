-- Reverses 20270228090000_rate_card_second_person. Only what it added is dropped. It refuses while a rate card is flagged as confirmed by the only person who could: that flag is the record of an
-- exception to a control, and is copied out (and this stop removed by hand) before rolling back.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PricingSetting" WHERE "confirmedSingleHolder") THEN
    RAISE EXCEPTION 'A rate card confirmed by the only person who could is recorded: keep a copy before rolling back.';
  END IF;
END $$;

ALTER TABLE "PricingSetting" DROP CONSTRAINT "PricingSetting_own_confirm_check";
ALTER TABLE "PricingSetting" DROP COLUMN "changedByUserIds", DROP COLUMN "firstConfirmedByUserId", DROP COLUMN "confirmedSingleHolder";

COMMIT;
