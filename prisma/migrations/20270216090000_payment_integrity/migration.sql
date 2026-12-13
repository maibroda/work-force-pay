-- Payroll controls phase 2, piece P5: payment integrity (requirements 5a to 5e of docs/plans/payroll-controls-phase2-plan.md; plan: docs/plans/payroll-payment-integrity-p5.md).
-- Additive only. No existing row is rewritten and nothing is back-filled: a payroll approved before this migration has no fingerprint and is not checked against one.
--
--  1. REJECTED joins the payment status type (a payment the bank refused). It is only ever set on a payment transaction.
--  2. Four nullable columns on PayrollRun: what was approved to be paid (a digest, the count and the total net pay).
--  3. PaymentTransaction.retryOfId: a failed payment tried again is a NEW row that points at the failed one.
--  4. PaymentException: a problem that holds a payroll's payments. Never deleted, never reopened, what was raised is never changed.
--  5. PaymentOutcomeEvent: every outcome given to a payment. Append-only.

ALTER TYPE "PaymentStatus" ADD VALUE 'REJECTED';

ALTER TABLE "PayrollRun" ADD COLUMN "approvedFingerprint" TEXT, ADD COLUMN "approvedCount" INTEGER, ADD COLUMN "approvedNet" DECIMAL(16,2), ADD COLUMN "approvedFingerprintAt" TIMESTAMP(3);

ALTER TABLE "PaymentTransaction" ADD COLUMN "retryOfId" TEXT;
CREATE INDEX "PaymentTransaction_retryOfId_idx" ON "PaymentTransaction"("retryOfId");
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_retryOfId_fkey" FOREIGN KEY ("retryOfId") REFERENCES "PaymentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "PaymentException" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "detail" JSONB NOT NULL DEFAULT '{}',
    "raisedBy" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedBy" TEXT,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,

    CONSTRAINT "PaymentException_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentException_runId_key_key" ON "PaymentException"("runId", "key");
CREATE INDEX "PaymentException_organizationId_runId_status_idx" ON "PaymentException"("organizationId", "runId", "status");
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_category_check" CHECK ("category" IN ('DUPLICATE_EMPLOYEE', 'SHARED_ACCOUNT', 'NO_BANK_DETAILS'));
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_severity_check" CHECK ("severity" IN ('CRITICAL', 'WARNING'));
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_status_check" CHECK ("status" IN ('OPEN', 'RESOLVED'));
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_detail_object_check" CHECK (jsonb_typeof("detail") = 'object');
-- a resolved exception names who resolved it, when, and a written reason; an open one has none of these
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_resolution_check" CHECK (
  ("status" = 'OPEN' AND "resolvedByUserId" IS NULL AND "resolvedAt" IS NULL AND "resolution" IS NULL)
  OR ("status" = 'RESOLVED' AND "resolvedByUserId" IS NOT NULL AND "resolvedBy" IS NOT NULL AND "resolvedAt" IS NOT NULL AND char_length(btrim("resolution")) >= 10 AND char_length("resolution") <= 1000)
);

-- Evidence: never removed, never reopened, and what was raised is never changed. The only change allowed is OPEN to RESOLVED, filling in who resolved it and why.
CREATE FUNCTION "payment_exception_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A payment exception cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'RESOLVED' THEN
    RAISE EXCEPTION 'A resolved payment exception cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."organizationId" <> OLD."organizationId" OR NEW."runId" <> OLD."runId" OR NEW."key" <> OLD."key" OR NEW."category" <> OLD."category"
     OR NEW."severity" <> OLD."severity" OR NEW."detail" <> OLD."detail" OR NEW."raisedBy" <> OLD."raisedBy" OR NEW."raisedByUserId" <> OLD."raisedByUserId" OR NEW."raisedAt" <> OLD."raisedAt" THEN
    RAISE EXCEPTION 'What was raised on a payment exception cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PaymentException_guard" BEFORE UPDATE OR DELETE ON "PaymentException" FOR EACH ROW EXECUTE FUNCTION "payment_exception_guard"();

CREATE TABLE "PaymentOutcomeEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "evidence" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL DEFAULT '',
    "byUserId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentOutcomeEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentOutcomeEvent_transactionId_createdAt_idx" ON "PaymentOutcomeEvent"("transactionId", "createdAt");
CREATE INDEX "PaymentOutcomeEvent_organizationId_idx" ON "PaymentOutcomeEvent"("organizationId");
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "PaymentTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_outcome_check" CHECK ("outcome" IN ('PAID', 'FAILED', 'REJECTED'));
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_source_check" CHECK ("source" IN ('BANK_STATEMENT', 'BATCH_RELEASE', 'MANUAL'));
-- a manual mark always says why
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_manual_reason_check" CHECK ("source" <> 'MANUAL' OR char_length(btrim("reason")) >= 5);
ALTER TABLE "PaymentOutcomeEvent" ADD CONSTRAINT "PaymentOutcomeEvent_text_length_check" CHECK (char_length("evidence") <= 200 AND char_length("reason") <= 1000);

CREATE FUNCTION "payment_outcome_event_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A payment outcome cannot be changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PaymentOutcomeEvent_append_only" BEFORE UPDATE OR DELETE ON "PaymentOutcomeEvent" FOR EACH ROW EXECUTE FUNCTION "payment_outcome_event_append_only"();
