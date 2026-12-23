-- A second person confirms the rate card (docs/plans/rate-card-second-person.md). Three new columns and one check; no existing row is rewritten.
ALTER TABLE "PricingSetting"
  ADD COLUMN "changedByUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "firstConfirmedByUserId" TEXT,
  ADD COLUMN "confirmedSingleHolder" BOOLEAN NOT NULL DEFAULT false;

-- Whoever changed a figure is not the confirmer, unless nobody else could (flagged) or somebody else confirmed first.
ALTER TABLE "PricingSetting" ADD CONSTRAINT "PricingSetting_own_confirm_check" CHECK (
  "confirmedSingleHolder"
  OR "confirmedByUserId" IS NULL
  OR NOT ("confirmedByUserId" = ANY("changedByUserIds"))
  OR ("firstConfirmedByUserId" IS NOT NULL AND "firstConfirmedByUserId" <> "confirmedByUserId")
);
