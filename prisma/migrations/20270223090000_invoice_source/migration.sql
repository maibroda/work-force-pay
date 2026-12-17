-- E3a: a client invoice no longer has to come from a payroll run. Schema only: nothing creates such an invoice yet.
-- Additive and non-destructive: no row is rewritten or removed. Every existing invoice becomes source PAYROLL_RUN with its run and period unchanged.
-- Dropping NOT NULL and adding a column with a constant default are metadata-only changes in PostgreSQL (no table rewrite).

-- CreateEnum
CREATE TYPE "InvoiceSource" AS ENUM ('PAYROLL_RUN', 'ATTENDANCE', 'MANUAL');

-- AlterTable
ALTER TABLE "ClientInvoice" ALTER COLUMN "runId" DROP NOT NULL,
ALTER COLUMN "periodId" DROP NOT NULL,
ADD COLUMN     "source" "InvoiceSource" NOT NULL DEFAULT 'PAYROLL_RUN',
ADD COLUMN     "billingMonth" DATE;

-- A payroll invoice can never lose its run or its period. Prisma cannot express a check, so it lives here only.
ALTER TABLE "ClientInvoice" ADD CONSTRAINT "ClientInvoice_payroll_run_present"
  CHECK ("source" <> 'PAYROLL_RUN' OR ("runId" IS NOT NULL AND "periodId" IS NOT NULL));

-- An invoice made from attendance says which month it bills.
ALTER TABLE "ClientInvoice" ADD CONSTRAINT "ClientInvoice_attendance_month_present"
  CHECK ("source" <> 'ATTENDANCE' OR "billingMonth" IS NOT NULL);

-- A client's month is billed from attendance once: a cancelled invoice no longer holds it. Prisma cannot express a partial index, so it lives here only.
CREATE UNIQUE INDEX "ClientInvoice_attendance_month_key" ON "ClientInvoice"("organizationId", "clientId", "billingMonth")
  WHERE "source" = 'ATTENDANCE' AND "status" <> 'CANCELLED';

-- The existing (clientId, runId) unique rule is unchanged: PostgreSQL treats missing run ids as different, so invoices without a run never collide on it.

-- A posted invoice is history (migration 20261015090000): the trigger below lists the columns that can never change after posting. The two new
-- columns join that list, so a posted invoice cannot be re-labelled or moved to another billing month (which would also free or take its
-- attendance-month slot). Everything else in the function is exactly as it was; the trigger itself is unchanged.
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
     OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
     OR NEW."source" IS DISTINCT FROM OLD."source" OR NEW."billingMonth" IS DISTINCT FROM OLD."billingMonth" THEN
    RAISE EXCEPTION 'A posted invoice cannot be edited; put it right with a credit or debit note, or cancel it.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
