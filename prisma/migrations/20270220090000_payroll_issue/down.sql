-- Reverses 20270220090000_payroll_issue: removes the Issue step's columns and its CHECK.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run if any payroll was issued by a person after the migration (that record of who released the payslips, and when, would be lost). Payrolls that
-- were only back-filled by the migration ("Issued on approval (before the Issue step existed)") are not a real record and are dropped with the columns. Back real records up first.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PayrollRun" WHERE "payslipsIssuedAt" IS NOT NULL AND "payslipsIssuedBy" IS DISTINCT FROM 'Issued on approval (before the Issue step existed)') THEN
    RAISE EXCEPTION 'Payslips have been issued by a person since the Issue step began. Back up that record and decide what to do with it first: this script never deletes it.';
  END IF;
END $$;

ALTER TABLE "PayrollRun" DROP CONSTRAINT "PayrollRun_issue_recorded_together_check";
ALTER TABLE "PayrollRun" DROP COLUMN "payslipsIssuedByUserId";
ALTER TABLE "PayrollRun" DROP COLUMN "payslipsIssuedBy";
ALTER TABLE "PayrollRun" DROP COLUMN "payslipsIssuedAt";

COMMIT;
