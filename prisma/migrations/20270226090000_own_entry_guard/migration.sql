-- Nobody approves what they entered (docs/plans/self-approval-guard.md). Empty columns only: no existing row is rewritten. A row entered before this has no account recorded and is
-- unaffected by the check below; the application compares the name instead.

ALTER TABLE "Overtime"
  ADD COLUMN "createdByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "Deduction"
  ADD COLUMN "requestedByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "OtherEarning"
  ADD COLUMN "createdBy" TEXT,
  ADD COLUMN "createdByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "Arrears"
  ADD COLUMN "requestedByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "StaffMovement"
  ADD COLUMN "requestedByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "ExitRecord"
  ADD COLUMN "initiatedByUserId" TEXT,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

ALTER TABLE "LeaveRequest"
  ADD COLUMN "requestedByUserId" TEXT,
  ADD COLUMN "approvedSingleHolder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedSingleReason" TEXT;

-- The database's own backstop: the account that entered a row is not the account that approved it, unless the row is flagged as approved by the only person who could.
ALTER TABLE "Overtime" ADD CONSTRAINT "Overtime_own_entry_check" CHECK ("approvedSingleHolder" OR "createdByUserId" IS NULL OR "approvedByUserId" IS NULL OR "createdByUserId" <> "approvedByUserId");
ALTER TABLE "Deduction" ADD CONSTRAINT "Deduction_own_entry_check" CHECK ("approvedSingleHolder" OR "requestedByUserId" IS NULL OR "approvedByUserId" IS NULL OR "requestedByUserId" <> "approvedByUserId");
ALTER TABLE "OtherEarning" ADD CONSTRAINT "OtherEarning_own_entry_check" CHECK ("approvedSingleHolder" OR "createdByUserId" IS NULL OR "approvedByUserId" IS NULL OR "createdByUserId" <> "approvedByUserId");
ALTER TABLE "Arrears" ADD CONSTRAINT "Arrears_own_entry_check" CHECK ("approvedSingleHolder" OR "requestedByUserId" IS NULL OR "approvedByUserId" IS NULL OR "requestedByUserId" <> "approvedByUserId");
ALTER TABLE "StaffMovement" ADD CONSTRAINT "StaffMovement_own_entry_check" CHECK ("approvedSingleHolder" OR "requestedByUserId" IS NULL OR "approvedByUserId" IS NULL OR "requestedByUserId" <> "approvedByUserId");
ALTER TABLE "ExitRecord" ADD CONSTRAINT "ExitRecord_own_entry_check" CHECK ("approvedSingleHolder" OR "initiatedByUserId" IS NULL OR "approvedByUserId" IS NULL OR "initiatedByUserId" <> "approvedByUserId");
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_own_entry_check" CHECK ("status" <> 'APPROVED' OR "approvedSingleHolder" OR "requestedByUserId" IS NULL OR "decidedById" IS NULL OR "requestedByUserId" <> "decidedById");
