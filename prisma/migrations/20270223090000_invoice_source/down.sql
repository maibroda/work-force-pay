-- Reverses 20270223090000_invoice_source: puts the run and period back as required and removes the source, the billing month and their rules.
-- It REFUSES TO RUN if any invoice exists that does not come from a payroll run (a missing run or period, or a source other than PAYROLL_RUN), because
-- those invoices cannot be given a run they never had and deleting them would lose financial records. Roll back only before the feature is used, or
-- after those invoices have been dealt with on the founder's instruction and a verified backup.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ClientInvoice" WHERE "runId" IS NULL OR "periodId" IS NULL OR "source" <> 'PAYROLL_RUN') THEN
    RAISE EXCEPTION 'Cannot roll back invoice_source: invoices without a payroll run exist. Nothing was changed.';
  END IF;
END $$;

DROP INDEX "ClientInvoice_attendance_month_key";
ALTER TABLE "ClientInvoice" DROP CONSTRAINT "ClientInvoice_attendance_month_present";
ALTER TABLE "ClientInvoice" DROP CONSTRAINT "ClientInvoice_payroll_run_present";
ALTER TABLE "ClientInvoice" DROP COLUMN "billingMonth", DROP COLUMN "source";
ALTER TABLE "ClientInvoice" ALTER COLUMN "periodId" SET NOT NULL, ALTER COLUMN "runId" SET NOT NULL;
DROP TYPE "InvoiceSource";

-- Puts the protection function back exactly as migration 20261015090000 defined it (without the source and billing month).
CREATE OR REPLACE FUNCTION wfp_protect_client_invoices() RETURNS trigger AS $$
BEGIN
  IF current_setting('wfp.allow_ledger_reset', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status::text <> 'DRAFT' THEN
      RAISE EXCEPTION 'An invoice that has been submitted or posted cannot be deleted; cancel it instead.' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status::text IN ('DRAFT', 'SUBMITTED') THEN
    RETURN NEW;
  END IF;
  IF NEW.status::text IN ('DRAFT', 'SUBMITTED') THEN
    RAISE EXCEPTION 'A posted invoice cannot go back to a draft.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status::text = 'CANCELLED' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW."amountPaid" IS DISTINCT FROM OLD."amountPaid") THEN
    RAISE EXCEPTION 'A cancelled invoice cannot change.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId" OR NEW."clientId" IS DISTINCT FROM OLD."clientId"
     OR NEW."runId" IS DISTINCT FROM OLD."runId" OR NEW."periodId" IS DISTINCT FROM OLD."periodId"
     OR NEW."invoiceNumber" IS DISTINCT FROM OLD."invoiceNumber" OR NEW."invoiceDate" IS DISTINCT FROM OLD."invoiceDate"
     OR NEW."dueDate" IS DISTINCT FROM OLD."dueDate" OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
     OR NEW."directChargePct" IS DISTINCT FROM OLD."directChargePct" OR NEW."indirectChargePct" IS DISTINCT FROM OLD."indirectChargePct"
     OR NEW."totalDirectCharge" IS DISTINCT FROM OLD."totalDirectCharge" OR NEW."totalIndirectCharge" IS DISTINCT FROM OLD."totalIndirectCharge"
     OR NEW."vatPct" IS DISTINCT FROM OLD."vatPct" OR NEW."vatAmount" IS DISTINCT FROM OLD."vatAmount"
     OR NEW."whtPct" IS DISTINCT FROM OLD."whtPct" OR NEW."whtAmount" IS DISTINCT FROM OLD."whtAmount"
     OR NEW."totalAmount" IS DISTINCT FROM OLD."totalAmount" OR NEW."taxBasis" IS DISTINCT FROM OLD."taxBasis"
     OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy" THEN
    RAISE EXCEPTION 'A posted invoice cannot be edited; put it right with a credit or debit note, or cancel it.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
