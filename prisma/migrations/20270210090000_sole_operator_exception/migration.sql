-- Payroll governance step 3b: the sole-operator exception.
-- Additive, plus ONE change to an existing rule: the database guard that stops whoever prepared or submitted a payroll from approving it (wfp_guard_payroll_approval, from
-- 20261020090000_payroll_controls) is replaced by a version that has exactly one extra way through: the run is flagged selfApprovedException AND a live sole-operator exception
-- exists for that run, requested by that same person. Every other case is refused exactly as before. No existing row is changed, and no company has an exception until its
-- Tenant Owner asks for one, so nothing changes for any company by this migration.


-- AlterTable
ALTER TABLE "PayrollRun" ADD COLUMN     "selfApprovedException" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ApprovalException" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "acknowledgement" TEXT NOT NULL,
    "controlUserCount" INTEGER NOT NULL,
    "calculationCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "live" BOOLEAN,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,
    "revokedByUserId" TEXT,
    "revokeReason" TEXT,
    "reviewStatus" TEXT,
    "reviewDueOn" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewedByUserId" TEXT,
    "reviewOutcome" TEXT,
    "reviewNotes" TEXT,

    CONSTRAINT "ApprovalException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalException_organizationId_reviewStatus_idx" ON "ApprovalException"("organizationId", "reviewStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalException_runId_live_key" ON "ApprovalException"("runId", "live");

-- AddForeignKey
ALTER TABLE "ApprovalException" ADD CONSTRAINT "ApprovalException_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalException" ADD CONSTRAINT "ApprovalException_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Values and the one rule that cannot be bent: an exception is only ever granted to a company with exactly one person who can run payroll.
ALTER TABLE "ApprovalException"
  ADD CONSTRAINT "ApprovalException_status_check" CHECK ("status" IN ('ACTIVE', 'USED', 'REVOKED')),
  ADD CONSTRAINT "ApprovalException_reviewStatus_check" CHECK ("reviewStatus" IS NULL OR "reviewStatus" IN ('OUTSTANDING', 'COMPLETED', 'CANCELLED')),
  ADD CONSTRAINT "ApprovalException_reviewOutcome_check" CHECK ("reviewOutcome" IS NULL OR "reviewOutcome" IN ('CONFIRMED', 'CONCERNS')),
  ADD CONSTRAINT "ApprovalException_one_payroll_user_check" CHECK ("controlUserCount" = 1);

-- Exceptions are never deleted, who asked / when / why / what they acknowledged / which figures can never change, and a revoked one is final.
CREATE FUNCTION "approval_exception_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A sole-operator exception cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'REVOKED' THEN
    RAISE EXCEPTION 'A revoked sole-operator exception cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."runId" <> OLD."runId" OR NEW."requestedByUserId" <> OLD."requestedByUserId" OR NEW."requestedBy" <> OLD."requestedBy"
     OR NEW."requestedAt" <> OLD."requestedAt" OR NEW."reason" <> OLD."reason" OR NEW."acknowledgement" <> OLD."acknowledgement"
     OR NEW."controlUserCount" <> OLD."controlUserCount" OR NEW."calculationCount" <> OLD."calculationCount" THEN
    RAISE EXCEPTION 'Who asked for a sole-operator exception, when, why and for which figures cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ApprovalException_guard" BEFORE UPDATE OR DELETE ON "ApprovalException" FOR EACH ROW EXECUTE FUNCTION "approval_exception_guard"();

-- Whoever prepared or submitted a payroll cannot be the one who approves it, whatever the application does: EXCEPT under a live sole-operator exception for that run and that person.
CREATE OR REPLACE FUNCTION wfp_guard_payroll_approval() RETURNS trigger AS $$
BEGIN
  IF current_setting('wfp.allow_ledger_reset', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF NEW."approvedByUserId" IS NULL THEN
      RAISE EXCEPTION 'A payroll approval must record who approved it.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."approvedByUserId" = ANY(COALESCE(NEW."preparedByUserIds", ARRAY[]::TEXT[])) OR NEW."approvedByUserId" = NEW."submittedByUserId" THEN
      IF NOT (
        NEW."selfApprovedException"
        AND EXISTS (
          SELECT 1 FROM "ApprovalException" e
           WHERE e."runId" = NEW.id AND e."requestedByUserId" = NEW."approvedByUserId" AND e."status" IN ('ACTIVE', 'USED') AND e."live" IS TRUE
        )
      ) THEN
        RAISE EXCEPTION 'You prepared or submitted this payroll, so someone else has to approve it.' USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
