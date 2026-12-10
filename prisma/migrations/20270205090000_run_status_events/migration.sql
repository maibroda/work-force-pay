-- Payroll controls, phase A1: a history of every status a payroll run passes through (who, when, why), and the person who released each payment.
-- ADDITIVE ONLY: one new table, its indexes and foreign keys, and three new nullable columns on "PaymentBatch". Nothing existing is dropped, altered or rewritten, and no
-- existing row is touched. No pay figure, tax, deduction or payroll status value changes.

CREATE TABLE "RunStatusEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "fromStatus" "RunStatus",
    "toStatus" "RunStatus" NOT NULL,
    "byUserId" TEXT,
    "byName" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunStatusEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RunStatusEvent_runId_createdAt_idx" ON "RunStatusEvent"("runId", "createdAt");
CREATE INDEX "RunStatusEvent_organizationId_idx" ON "RunStatusEvent"("organizationId");

ALTER TABLE "RunStatusEvent" ADD CONSTRAINT "RunStatusEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RunStatusEvent" ADD CONSTRAINT "RunStatusEvent_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The history is append-only: a row can be added, never changed or removed, whoever is connected to the database. (TRUNCATE is not intercepted, so the seed script's full reset of a disposable database still works.)
CREATE FUNCTION "run_status_event_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A payroll status history entry cannot be changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "RunStatusEvent_append_only" BEFORE UPDATE OR DELETE ON "RunStatusEvent" FOR EACH ROW EXECUTE FUNCTION "run_status_event_append_only"();

-- Who released a payment batch: the user id, the name as it was, and the time. Empty for batches paid before this change.
ALTER TABLE "PaymentBatch" ADD COLUMN "paidBy" TEXT, ADD COLUMN "paidByUserId" TEXT, ADD COLUMN "paidAt" TIMESTAMP(3);
