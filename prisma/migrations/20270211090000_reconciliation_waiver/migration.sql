-- Payroll governance step 4a: the reconciliation waiver and critical findings.
-- Additive only: three new tables, their checks and guards. No existing table, column or row is changed, and no company has a waiver or a finding until someone asks for or
-- raises one, so nothing changes for any company by this migration. A waiver never makes a payroll Reconciled (that is done only by the three-way tie-out).


-- CreateTable
CREATE TABLE "ReconciliationWaiver" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "live" BOOLEAN,
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "investigation" TEXT,
    "payslipTotal" DECIMAL(16,2) NOT NULL,
    "ledgerTotal" DECIMAL(16,2),
    "bankTotal" DECIMAL(16,2),
    "differenceTotal" DECIMAL(16,2) NOT NULL,
    "missingFigures" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "materialityThreshold" DECIMAL(16,2) NOT NULL,
    "unexplained" DECIMAL(16,2) NOT NULL,
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "followUpDueOn" TEXT,
    "followUpStatus" TEXT,
    "followUpDoneAt" TIMESTAMP(3),

    CONSTRAINT "ReconciliationWaiver_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationWaiverItem" (
    "id" TEXT NOT NULL,
    "waiverId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "note" TEXT,

    CONSTRAINT "ReconciliationWaiverItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationFinding" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(16,2),
    "status" TEXT NOT NULL,
    "raisedBy" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedBy" TEXT,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,

    CONSTRAINT "ReconciliationFinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReconciliationWaiver_organizationId_followUpStatus_idx" ON "ReconciliationWaiver"("organizationId", "followUpStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ReconciliationWaiver_runId_live_key" ON "ReconciliationWaiver"("runId", "live");

-- CreateIndex
CREATE INDEX "ReconciliationWaiverItem_waiverId_idx" ON "ReconciliationWaiverItem"("waiverId");

-- CreateIndex
CREATE INDEX "ReconciliationFinding_organizationId_runId_status_idx" ON "ReconciliationFinding"("organizationId", "runId", "status");

-- AddForeignKey
ALTER TABLE "ReconciliationWaiver" ADD CONSTRAINT "ReconciliationWaiver_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationWaiver" ADD CONSTRAINT "ReconciliationWaiver_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationWaiverItem" ADD CONSTRAINT "ReconciliationWaiverItem_waiverId_fkey" FOREIGN KEY ("waiverId") REFERENCES "ReconciliationWaiver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationFinding" ADD CONSTRAINT "ReconciliationFinding_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationFinding" ADD CONSTRAINT "ReconciliationFinding_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Values, and the rules that cannot be bent whatever the application does.
ALTER TABLE "ReconciliationWaiver"
  ADD CONSTRAINT "ReconciliationWaiver_status_check" CHECK ("status" IN ('REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
  ADD CONSTRAINT "ReconciliationWaiver_live_check" CHECK ("live" IS NULL OR "status" IN ('REQUESTED', 'APPROVED')),
  ADD CONSTRAINT "ReconciliationWaiver_followUp_check" CHECK ("followUpStatus" IS NULL OR "followUpStatus" IN ('OPEN', 'DONE')),
  ADD CONSTRAINT "ReconciliationWaiver_amounts_check" CHECK ("differenceTotal" >= 0 AND "unexplained" >= 0 AND "materialityThreshold" > 0),
  -- independent approval: whoever asked can never be the one who approved or rejected (withdrawing is the requester's own act)
  ADD CONSTRAINT "ReconciliationWaiver_independent_check" CHECK ("status" NOT IN ('APPROVED', 'REJECTED') OR ("decidedByUserId" IS NOT NULL AND "decidedByUserId" <> "requestedByUserId"));

ALTER TABLE "ReconciliationWaiverItem"
  ADD CONSTRAINT "ReconciliationWaiverItem_amount_check" CHECK ("amount" > 0),
  -- ordinary categories only: the critical ones are findings, never waivable items
  ADD CONSTRAINT "ReconciliationWaiverItem_category_check" CHECK ("category" IN ('PAYMENT_IN_TRANSIT', 'RETURNED_PAYMENT', 'BANK_CHARGE', 'TIMING_DIFFERENCE', 'OTHER_EXPLAINED'));

ALTER TABLE "ReconciliationFinding"
  ADD CONSTRAINT "ReconciliationFinding_status_check" CHECK ("status" IN ('OPEN', 'RESOLVED')),
  -- the centrally fixed critical categories
  ADD CONSTRAINT "ReconciliationFinding_category_check" CHECK ("category" IN ('SUSPECTED_FRAUD', 'DUPLICATE_PAYMENT', 'UNAUTHORISED_BANKING_CHANGE', 'UNEXPLAINED_PAYMENT_DISCREPANCY', 'PAYROLL_DATA_MANIPULATION')),
  ADD CONSTRAINT "ReconciliationFinding_resolved_check" CHECK ("status" = 'OPEN' OR ("resolvedByUserId" IS NOT NULL AND "resolvedByUserId" <> "raisedByUserId" AND "resolution" IS NOT NULL AND length(trim("resolution")) > 0));

-- A waiver is never deleted; what was asked, why and against which figures never changes; a rejected or withdrawn one is final; an approved one changes only its live flag and follow-up.
CREATE FUNCTION "reconciliation_waiver_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A reconciliation waiver cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" IN ('REJECTED', 'WITHDRAWN') THEN
    RAISE EXCEPTION 'A closed reconciliation waiver cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."runId" <> OLD."runId" OR NEW."requestedBy" <> OLD."requestedBy" OR NEW."requestedByUserId" <> OLD."requestedByUserId"
     OR NEW."requestedAt" <> OLD."requestedAt" OR NEW."reason" <> OLD."reason" OR NEW."investigation" IS DISTINCT FROM OLD."investigation"
     OR NEW."payslipTotal" <> OLD."payslipTotal" OR NEW."ledgerTotal" IS DISTINCT FROM OLD."ledgerTotal" OR NEW."bankTotal" IS DISTINCT FROM OLD."bankTotal"
     OR NEW."differenceTotal" <> OLD."differenceTotal" OR NEW."missingFigures" <> OLD."missingFigures"
     OR NEW."materialityThreshold" <> OLD."materialityThreshold" OR NEW."unexplained" <> OLD."unexplained" THEN
    RAISE EXCEPTION 'What was asked for in a reconciliation waiver, why, and against which figures cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'APPROVED' AND (NEW."status" <> 'APPROVED' OR NEW."decidedBy" IS DISTINCT FROM OLD."decidedBy" OR NEW."decidedByUserId" IS DISTINCT FROM OLD."decidedByUserId"
     OR NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt" OR NEW."decisionNote" IS DISTINCT FROM OLD."decisionNote" OR NEW."followUpDueOn" IS DISTINCT FROM OLD."followUpDueOn") THEN
    RAISE EXCEPTION 'An approved reconciliation waiver cannot be reopened, and its decision cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ReconciliationWaiver_guard" BEFORE UPDATE OR DELETE ON "ReconciliationWaiver" FOR EACH ROW EXECUTE FUNCTION "reconciliation_waiver_guard"();

CREATE FUNCTION "reconciliation_waiver_item_guard"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'An outstanding item on a reconciliation waiver cannot be changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ReconciliationWaiverItem_guard" BEFORE UPDATE OR DELETE ON "ReconciliationWaiverItem" FOR EACH ROW EXECUTE FUNCTION "reconciliation_waiver_item_guard"();

-- A finding is never deleted; what was raised never changes; a resolved one is final.
CREATE FUNCTION "reconciliation_finding_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A critical finding cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'RESOLVED' THEN
    RAISE EXCEPTION 'A resolved critical finding cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."runId" <> OLD."runId" OR NEW."category" <> OLD."category" OR NEW."description" <> OLD."description"
     OR NEW."amount" IS DISTINCT FROM OLD."amount" OR NEW."raisedBy" <> OLD."raisedBy" OR NEW."raisedByUserId" <> OLD."raisedByUserId" OR NEW."raisedAt" <> OLD."raisedAt" THEN
    RAISE EXCEPTION 'What a critical finding says, and who raised it and when, cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ReconciliationFinding_guard" BEFORE UPDATE OR DELETE ON "ReconciliationFinding" FOR EACH ROW EXECUTE FUNCTION "reconciliation_finding_guard"();
