-- Reverses 20270210090000_sole_operator_exception: puts the approval guard back exactly as it was in 20261020090000_payroll_controls, then removes the exception table and the run flag.
-- The record of every exception and its follow-up review is lost when this is run. Pre-check (rows that would be lost):
--   SELECT count(*) FROM "ApprovalException";   SELECT count(*) FROM "PayrollRun" WHERE "selfApprovedException";
-- Payrolls already approved under an exception stay approved; they simply no longer say how.

-- Whoever prepared or submitted a payroll cannot be the one who approves it, whatever the application does.
CREATE OR REPLACE FUNCTION wfp_guard_payroll_approval() RETURNS trigger AS $$
BEGIN
  IF current_setting('wfp.allow_ledger_reset', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF NEW."approvedByUserId" IS NULL THEN
      RAISE EXCEPTION 'A payroll approval must record who approved it.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."approvedByUserId" = ANY(COALESCE(NEW."preparedByUserIds", ARRAY[]::TEXT[])) OR NEW."approvedByUserId" = NEW."submittedByUserId" THEN
      RAISE EXCEPTION 'You prepared or submitted this payroll, so someone else has to approve it.' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "ApprovalException_guard" ON "ApprovalException";
DROP FUNCTION IF EXISTS "approval_exception_guard"();
DROP TABLE IF EXISTS "ApprovalException";
ALTER TABLE "PayrollRun" DROP COLUMN IF EXISTS "selfApprovedException";
