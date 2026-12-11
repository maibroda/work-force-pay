-- Payroll governance step 4b: archiving of payrolls at the authorised close of an accounting period, and the link from a superseded payroll to its replacement.
-- Additive: five nullable columns on "PayrollRun", two indexes, a self link, two checks and one guard. No existing row changes (no payroll is archived or superseded today, so every
-- row satisfies the checks), and no company has an archived payroll until an authorised person closes a period that holds a payroll which qualifies.

-- AlterTable
ALTER TABLE "PayrollRun" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedBy" TEXT,
ADD COLUMN     "archivedByUserId" TEXT,
ADD COLUMN     "archivedPeriodId" TEXT,
ADD COLUMN     "supersededByRunId" TEXT;

-- CreateIndex
CREATE INDEX "PayrollRun_archivedPeriodId_idx" ON "PayrollRun"("archivedPeriodId");

-- CreateIndex
CREATE INDEX "PayrollRun_supersededByRunId_idx" ON "PayrollRun"("supersededByRunId");

-- AddForeignKey
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_supersededByRunId_fkey" FOREIGN KEY ("supersededByRunId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A payroll is Archived exactly when it records who archived it, when, and the accounting period whose close archived it; otherwise none of the four is set.
-- A replacement link exists only on a Superseded payroll, and never points at itself.
ALTER TABLE "PayrollRun"
  ADD CONSTRAINT "PayrollRun_archived_check" CHECK (
    ("status" = 'ARCHIVED' AND "archivedAt" IS NOT NULL AND "archivedBy" IS NOT NULL AND "archivedByUserId" IS NOT NULL AND "archivedPeriodId" IS NOT NULL)
    OR ("status" <> 'ARCHIVED' AND "archivedAt" IS NULL AND "archivedBy" IS NULL AND "archivedByUserId" IS NULL AND "archivedPeriodId" IS NULL)
  ),
  ADD CONSTRAINT "PayrollRun_superseded_check" CHECK ("supersededByRunId" IS NULL OR ("status" = 'SUPERSEDED' AND "supersededByRunId" <> "id"));

-- The rules that cannot be bent, whatever the application does:
--   * an archived payroll is read-only: the only change allowed is the reopening of the accounting period it was closed in, which puts it back to the status it had;
--   * a payroll is archived only if it is posted, has no open critical finding, is Reconciled or has an APPROVED waiver, and every payment batch is paid (at least one exists);
--   * the replacement link of a superseded payroll is set once, never changed, and points at a payroll of the same company.
CREATE FUNCTION "wfp_guard_payroll_archive"() RETURNS trigger AS $$
BEGIN
  IF current_setting('wfp.allow_ledger_reset', true) = 'on' THEN RETURN NEW; END IF;

  IF OLD."status" = 'ARCHIVED' THEN
    IF NEW."status" IN ('RECONCILED', 'LOCKED', 'PAID')
       AND NEW."archivedAt" IS NULL AND NEW."archivedBy" IS NULL AND NEW."archivedByUserId" IS NULL AND NEW."archivedPeriodId" IS NULL
       AND (to_jsonb(NEW) - 'status' - 'archivedAt' - 'archivedBy' - 'archivedByUserId' - 'archivedPeriodId' - 'updatedAt')
         = (to_jsonb(OLD) - 'status' - 'archivedAt' - 'archivedBy' - 'archivedByUserId' - 'archivedPeriodId' - 'updatedAt') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An archived payroll cannot be changed. Reopen the accounting period it was closed in, with a reason.' USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."status" = 'ARCHIVED' THEN
    IF OLD."status" NOT IN ('RECONCILED', 'LOCKED', 'PAID') THEN
      RAISE EXCEPTION 'Only a posted payroll can be archived.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" <> 'RECONCILED' AND NOT EXISTS (
         SELECT 1 FROM "ReconciliationWaiver" w WHERE w."runId" = OLD."id" AND w."status" = 'APPROVED' AND w."live" IS TRUE) THEN
      RAISE EXCEPTION 'A payroll that is not reconciled can be archived only when a waiver for it has been approved.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "ReconciliationFinding" f WHERE f."runId" = OLD."id" AND f."status" = 'OPEN') THEN
      RAISE EXCEPTION 'A payroll with an open critical finding cannot be archived.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "PaymentBatch" b WHERE b."runId" = OLD."id")
       OR EXISTS (SELECT 1 FROM "PaymentBatch" b WHERE b."runId" = OLD."id" AND b."status"::text <> 'PAID') THEN
      RAISE EXCEPTION 'A payroll can be archived only when its payment is complete (every payment batch paid).' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF OLD."supersededByRunId" IS NOT NULL AND NEW."supersededByRunId" IS DISTINCT FROM OLD."supersededByRunId" THEN
    RAISE EXCEPTION 'The payroll that replaced a superseded payroll cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."supersededByRunId" IS NOT NULL AND OLD."supersededByRunId" IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM "PayrollRun" r WHERE r."id" = NEW."supersededByRunId" AND r."organizationId" = NEW."organizationId") THEN
      RAISE EXCEPTION 'A payroll can be replaced only by a payroll of the same company.' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "wfp_payroll_archive_guard" BEFORE UPDATE ON "PayrollRun" FOR EACH ROW EXECUTE FUNCTION "wfp_guard_payroll_archive"();
