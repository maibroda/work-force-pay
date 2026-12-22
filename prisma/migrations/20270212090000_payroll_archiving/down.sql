-- Reverses 20270212090000_payroll_archiving: removes the archiving columns, the replacement link, their checks and the guard.
-- It REFUSES while any payroll is Archived: the columns say who archived it, when and in which accounting period, and dropping them would lose that. Reopen the accounting
-- periods first (each reopening puts its payrolls back to the status they had), then run this. The replacement links are dropped (no code sets one today); pre-check:
--   SELECT count(*) FROM "PayrollRun" WHERE "status" = 'ARCHIVED';   SELECT count(*) FROM "PayrollRun" WHERE "supersededByRunId" IS NOT NULL;
-- The value ARCHIVED of the status enum stays (an enum value cannot be removed); nothing uses it.
-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PayrollRun" WHERE "status" = 'ARCHIVED') THEN
    RAISE EXCEPTION 'Archived payrolls exist. Reopen the accounting periods that archived them before reversing this migration.';
  END IF;
END
$$;
DROP TRIGGER IF EXISTS "wfp_payroll_archive_guard" ON "PayrollRun";
DROP FUNCTION IF EXISTS "wfp_guard_payroll_archive"();
ALTER TABLE "PayrollRun" DROP CONSTRAINT IF EXISTS "PayrollRun_archived_check";
ALTER TABLE "PayrollRun" DROP CONSTRAINT IF EXISTS "PayrollRun_superseded_check";
ALTER TABLE "PayrollRun" DROP CONSTRAINT IF EXISTS "PayrollRun_supersededByRunId_fkey";
DROP INDEX IF EXISTS "PayrollRun_archivedPeriodId_idx";
DROP INDEX IF EXISTS "PayrollRun_supersededByRunId_idx";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "archivedAt";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "archivedBy";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "archivedByUserId";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "archivedPeriodId";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "supersededByRunId";

COMMIT;
