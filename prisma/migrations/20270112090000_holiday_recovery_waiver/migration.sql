-- Piece C3 of the late-holiday adjustment (docs/plans/hourly-holiday-recovery-plan.md): waiving the balance of an overpayment, and handing a leaver's balance to the exit settlement.

-- AlterEnum: a waived adjustment
ALTER TYPE "HolidayAdjustmentStatus" ADD VALUE 'WAIVED';

-- AlterTable: who waived the balance, when, how much, and why
ALTER TABLE "HolidayAdjustment" ADD COLUMN "waivedBy" TEXT,
ADD COLUMN "waivedByUserId" TEXT,
ADD COLUMN "waivedAt" TIMESTAMP(3),
ADD COLUMN "waivedAmount" DECIMAL(16,2),
ADD COLUMN "waiveNote" TEXT;

-- AlterTable: a settlement line that recovers the balance of an overpayment of holiday pay
ALTER TABLE "ExitSettlementLine" ADD COLUMN "holidayAdjustmentId" TEXT;
