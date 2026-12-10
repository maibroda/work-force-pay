-- Reverses 20270208090000_payroll_tie_out: removes the six tie-out columns.
-- Before running it, runs that are already Reconciled keep that status (PostgreSQL cannot remove a status value), but lose the record of who tied them out and the three figures.
-- Pre-check (these runs would lose their record):  SELECT count(*) FROM "PayrollRun" WHERE "tieOutAt" IS NOT NULL;
ALTER TABLE "PayrollRun"
  DROP COLUMN "tieOutBy",
  DROP COLUMN "tieOutByUserId",
  DROP COLUMN "tieOutAt",
  DROP COLUMN "tieOutPayslipTotal",
  DROP COLUMN "tieOutLedgerTotal",
  DROP COLUMN "tieOutBankTotal";
