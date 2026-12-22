-- Reverses 20270219090000_error_log: removes the error log table.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run while the table holds any row. The log is a record of what failed, for whom and how often; nothing in this system deletes it (no retention rule exists).
-- Back it up and decide what to do with it first; this script never deletes a row. An empty table holds nothing and is dropped.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ErrorLog") THEN
    RAISE EXCEPTION 'The error log holds records. Back them up and decide what to do with them first.';
  END IF;
END $$;

DROP TABLE "ErrorLog";

COMMIT;
