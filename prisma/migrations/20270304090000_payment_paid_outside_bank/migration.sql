-- A rejected payment paid outside the bank is recorded as paid by two people (docs/plans/cancel-payment.md, part A).
-- One new table for the requests. No existing table, column or row is changed.

CREATE TABLE "PaymentOutsideBankRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "live" BOOLEAN DEFAULT true,
    "reference" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "PaymentOutsideBankRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentOutsideBankRequest_transactionId_live_key" ON "PaymentOutsideBankRequest"("transactionId", "live");
CREATE UNIQUE INDEX "PaymentOutsideBankRequest_organizationId_reference_live_key" ON "PaymentOutsideBankRequest"("organizationId", "reference", "live");
CREATE INDEX "PaymentOutsideBankRequest_organizationId_status_idx" ON "PaymentOutsideBankRequest"("organizationId", "status");

ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "PaymentTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_status_check" CHECK ("status" IN ('REQUESTED', 'APPROVED', 'DECLINED'));
-- waiting or approved is live; a declined one is not, so the payment and the reference can be asked for again
ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_live_check" CHECK (("status" = 'DECLINED' AND "live" IS NULL) OR ("status" <> 'DECLINED' AND "live" IS TRUE));
-- never decided by whoever asked; a waiting one names no decider, a decided one names one; a decline says why
ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_decision_check" CHECK (
  ("status" = 'REQUESTED' AND "decidedBy" IS NULL AND "decidedByUserId" IS NULL AND "decidedAt" IS NULL AND "decisionNote" IS NULL)
  OR ("status" <> 'REQUESTED' AND "decidedBy" IS NOT NULL AND "decidedByUserId" IS NOT NULL AND "decidedByUserId" <> "requestedByUserId" AND "decidedAt" IS NOT NULL
      AND ("status" <> 'DECLINED' OR char_length(btrim(coalesce("decisionNote", ''))) > 0))
);
ALTER TABLE "PaymentOutsideBankRequest" ADD CONSTRAINT "PaymentOutsideBankRequest_text_check" CHECK (
  char_length(btrim("reference")) >= 1 AND char_length("reference") <= 200 AND char_length(btrim("reason")) >= 5 AND char_length("reason") <= 1000 AND char_length(coalesce("decisionNote", '')) <= 1000
);

-- Evidence: never removed, never changed once decided, and what was asked is never changed. The only change allowed is the decision.
CREATE FUNCTION "payment_outside_bank_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A request to record a payment as paid outside the bank cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" <> 'REQUESTED' THEN
    RAISE EXCEPTION 'A decided request cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."organizationId" <> OLD."organizationId" OR NEW."transactionId" <> OLD."transactionId" OR NEW."reference" <> OLD."reference" OR NEW."reason" <> OLD."reason"
     OR NEW."requestedBy" <> OLD."requestedBy" OR NEW."requestedByUserId" <> OLD."requestedByUserId" OR NEW."requestedAt" <> OLD."requestedAt" THEN
    RAISE EXCEPTION 'What was asked cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PaymentOutsideBankRequest_guard" BEFORE UPDATE OR DELETE ON "PaymentOutsideBankRequest" FOR EACH ROW EXECUTE FUNCTION "payment_outside_bank_guard"();
