-- Piece C1 of the late-holiday adjustment (docs/plans/hourly-holiday-recovery-plan.md): the records for recovering an overpayment of holiday pay. Nothing reads or writes them yet, and the company switch is OFF by default.

-- AlterEnum: a negative adjustment being recovered, and one recovered in full
ALTER TYPE "HolidayAdjustmentStatus" ADD VALUE 'RECOVERING';
ALTER TYPE "HolidayAdjustmentStatus" ADD VALUE 'RECOVERED';

-- AlterTable: the date the person was told about the recovery
ALTER TABLE "HolidayAdjustment" ADD COLUMN "noticeGivenOn" DATE;

-- AlterTable: the company switch for recovery, OFF by default, with who changed it, when and why
ALTER TABLE "HourlyPaySetting" ADD COLUMN "holidayRecoveryEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "holidayRecoveryChangedBy" TEXT,
ADD COLUMN "holidayRecoveryChangedByUserId" TEXT,
ADD COLUMN "holidayRecoveryChangedAt" TIMESTAMP(3),
ADD COLUMN "holidayRecoveryReason" TEXT;

-- CreateTable: one cut for each adjustment and payroll run
CREATE TABLE "HolidayAdjustmentRecovery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "adjustmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "recordId" TEXT,
    "amount" DECIMAL(16,2) NOT NULL,
    "balanceAfter" DECIMAL(16,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HolidayAdjustmentRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HolidayAdjustmentRecovery_organizationId_employeeId_idx" ON "HolidayAdjustmentRecovery"("organizationId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "HolidayAdjustmentRecovery_adjustmentId_runId_key" ON "HolidayAdjustmentRecovery"("adjustmentId", "runId");

-- AddForeignKey
ALTER TABLE "HolidayAdjustmentRecovery" ADD CONSTRAINT "HolidayAdjustmentRecovery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HolidayAdjustmentRecovery" ADD CONSTRAINT "HolidayAdjustmentRecovery_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "HolidayAdjustment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
