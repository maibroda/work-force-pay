-- Archiving after a failed payment was tried again (docs/plans/payment-state-after-retry.md).
-- The guard of 20270212090000 asked for every payment batch to be Paid. Since 20270216090000 a failed payment can be tried again in a new batch, and the old batch keeps the status Failed,
-- so a fully paid payroll could not be archived and the close of its period failed. Only the payment check of the function changes: no table, column or row is touched.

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
    -- The same test as the application (paymentStateOfRun). A payment has been REPLACED when another was made to try it again.
    -- A batch holding no replaced payment is judged by its own status. One that does keeps the status it had when the payment failed, so it is judged by the payments still standing in it.
    IF NOT EXISTS (SELECT 1 FROM "PaymentBatch" b WHERE b."runId" = OLD."id")
       OR EXISTS (
         SELECT 1 FROM "PaymentBatch" b
         WHERE b."runId" = OLD."id" AND b."status"::text <> 'PAID'
           AND NOT EXISTS (SELECT 1 FROM "PaymentTransaction" o JOIN "PaymentTransaction" r ON r."retryOfId" = o."id" WHERE o."batchId" = b."id"))
       OR EXISTS (
         SELECT 1 FROM "PaymentBatch" b JOIN "PaymentTransaction" t ON t."batchId" = b."id"
         WHERE b."runId" = OLD."id" AND t."status"::text <> 'PAID'
           AND NOT EXISTS (SELECT 1 FROM "PaymentTransaction" r WHERE r."retryOfId" = t."id")
           AND EXISTS (SELECT 1 FROM "PaymentTransaction" o JOIN "PaymentTransaction" r ON r."retryOfId" = o."id" WHERE o."batchId" = b."id")) THEN
      RAISE EXCEPTION 'A payroll can be archived only when its payment is complete (every payment paid).' USING ERRCODE = 'restrict_violation';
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
