-- D7, slice 1: what an invoice on a contract needs before it can be issued. One new enum and one column on Contract.
-- Additive only: every existing and new contract defaults to PAYROLL_LOCKED, which is exactly today's rule (an invoice needs a locked payroll). Nothing reads the column yet,
-- so no invoice, payroll or figure changes. ATTENDANCE_LOCKED exists for slice 3 and cannot be chosen anywhere yet.
-- CreateEnum
CREATE TYPE "ContractInvoiceBasis" AS ENUM ('PAYROLL_LOCKED', 'ATTENDANCE_LOCKED');

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "invoiceBasis" "ContractInvoiceBasis" NOT NULL DEFAULT 'PAYROLL_LOCKED';
