-- Payroll governance step 2: the three-way tie-out.
-- Additive only: six empty columns on the payroll run. No existing row is changed and no payroll moves status because of this migration.
-- (The Reconciled status itself was added in 20270207090000_payroll_review_step.)
-- These columns are NOT the older reconciledBy/reconciledAt/reconciliationNote, which are the sign-off of the comparison with the previous payroll.

-- Who tied the payroll out and when, and the three figures that were found equal: net pay on the payslips, net salaries payable in the ledger, net pay in the bank payments.
ALTER TABLE "PayrollRun"
  ADD COLUMN "tieOutBy" TEXT,
  ADD COLUMN "tieOutByUserId" TEXT,
  ADD COLUMN "tieOutAt" TIMESTAMP(3),
  ADD COLUMN "tieOutPayslipTotal" DECIMAL(16,2),
  ADD COLUMN "tieOutLedgerTotal" DECIMAL(16,2),
  ADD COLUMN "tieOutBankTotal" DECIMAL(16,2);
