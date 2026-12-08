-- Reverses 20270131090000_contract_invoice_basis: removes the column and its enum.
-- Safe while every contract is on PAYROLL_LOCKED (nothing else can be chosen yet), and no invoice, payroll or figure ever read it. Once slice 3 lets a contract use
-- ATTENDANCE_LOCKED, rolling this back would lose that choice: check first.
ALTER TABLE "Contract" DROP COLUMN "invoiceBasis";
DROP TYPE "ContractInvoiceBasis";
