-- Reverses 20270221090000_statutory_pack_draft: removes the staged starter-pack drafts.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run while any ACTIVATED draft exists: that row is the record of who verified a statutory figure, when, and against what source. Back it up and decide
-- what to do with it first; this script never deletes it. Drafts that were only loaded (never activated) hold nothing but the pack's own figures and are dropped with the table.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "StatutoryPackDraft" WHERE "status" = 'ACTIVATED') THEN
    RAISE EXCEPTION 'Starter-pack figures have been activated. Back up the verification record (who, when, source) and decide what to do with it first.';
  END IF;
END $$;

DROP TABLE "StatutoryPackDraft";

COMMIT;
