-- Payroll controls phase 2, piece P4: the documented review (requirement 4c of docs/plans/payroll-controls-phase2-plan.md).
-- Additive only: one new table. No existing row is read or rewritten, and nothing is back-filled: a payroll reviewed before this migration has no record.
-- A record is evidence, so the database itself refuses to change or remove one (a trigger, like RunStatusEvent).

CREATE TABLE "PayrollReviewRecord" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reviewerUserId" TEXT NOT NULL,
    "reviewer" TEXT NOT NULL,
    "selfReview" BOOLEAN NOT NULL DEFAULT false,
    "comments" TEXT NOT NULL DEFAULT '',
    "findings" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollReviewRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PayrollReviewRecord_runId_createdAt_idx" ON "PayrollReviewRecord"("runId", "createdAt");
CREATE INDEX "PayrollReviewRecord_organizationId_idx" ON "PayrollReviewRecord"("organizationId");

ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PASSED: the reviewer passed the payroll on. RETURNED: the reviewer took their review back (a reason is required). A note is at most 2000 characters.
ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_outcome_check" CHECK ("outcome" IN ('PASSED', 'RETURNED'));
ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_return_reason_check" CHECK ("outcome" <> 'RETURNED' OR length(btrim("comments")) > 0);
ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_comments_length_check" CHECK (char_length("comments") <= 2000);
ALTER TABLE "PayrollReviewRecord" ADD CONSTRAINT "PayrollReviewRecord_findings_array_check" CHECK (jsonb_typeof("findings") = 'array');

-- Append-only: a row can be added, never changed or removed, whoever is connected to the database. (TRUNCATE is not intercepted, so the seed script's disposable database still works.)
CREATE FUNCTION "payroll_review_record_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A payroll review record cannot be changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PayrollReviewRecord_append_only" BEFORE UPDATE OR DELETE ON "PayrollReviewRecord" FOR EACH ROW EXECUTE FUNCTION "payroll_review_record_append_only"();
