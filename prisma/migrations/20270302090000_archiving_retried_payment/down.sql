-- Reverses 20270302090000_archiving_retried_payment: the guard goes back to asking for every payment batch to be Paid. No data changes. Payrolls already archived stay archived.
-- After this, closing a period that holds a payroll with a payment that was tried again fails again, unless the application is rolled back with it.

CREATE OR REPLACE FUNCTION "wfp_guard_payroll_archive"() RETURNS trigger AS $$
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
