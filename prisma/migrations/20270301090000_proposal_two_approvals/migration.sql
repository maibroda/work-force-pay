-- Where every pricing owner set a price, two of them approve it (docs/plans/proposal-price-two-approvals.md). One empty column: no existing row is rewritten.
ALTER TABLE "Proposal" ADD COLUMN "firstApprovedByUserId" TEXT;

-- The database's backstop now also allows the second of two approvals.
ALTER TABLE "Proposal" DROP CONSTRAINT "Proposal_own_price_check";
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_own_price_check" CHECK (
  "approvedSingleHolder"
  OR "approvedByUserId" IS NULL
  OR NOT ("approvedByUserId" = ANY("pricedByUserIds"))
  OR ("firstApprovedByUserId" IS NOT NULL AND "firstApprovedByUserId" <> "approvedByUserId")
);

-- What a sent proposal says cannot change: the guard as before, now also covering the first approval.
CREATE OR REPLACE FUNCTION wfp_proposal_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A proposal is never deleted; withdraw it instead.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" IN ('ACCEPTED', 'DECLINED', 'SUPERSEDED', 'WITHDRAWN') THEN
    RAISE EXCEPTION 'This proposal has been decided and cannot change.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'SENT' THEN
    IF NEW."status" NOT IN ('SENT', 'ACCEPTED', 'DECLINED', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'A sent proposal can only be accepted, declined or superseded.' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."leadId" IS DISTINCT FROM OLD."leadId" OR NEW."number" IS DISTINCT FROM OLD."number" OR NEW."packageKey" IS DISTINCT FROM OLD."packageKey"
       OR NEW."headcount" IS DISTINCT FROM OLD."headcount" OR NEW."termMonths" IS DISTINCT FROM OLD."termMonths" OR NEW."extraHours" IS DISTINCT FROM OLD."extraHours"
       OR NEW."discountPct" IS DISTINCT FROM OLD."discountPct" OR NEW."discountReason" IS DISTINCT FROM OLD."discountReason" OR NEW."addOnCodes" IS DISTINCT FROM OLD."addOnCodes"
       OR NEW."quote"::text IS DISTINCT FROM OLD."quote"::text OR NEW."monthlyFee" IS DISTINCT FROM OLD."monthlyFee" OR NEW."onboardingFee" IS DISTINCT FROM OLD."onboardingFee"
       OR NEW."marginPct" IS DISTINCT FROM OLD."marginPct" OR NEW."belowTarget" IS DISTINCT FROM OLD."belowTarget" OR NEW."validUntil" IS DISTINCT FROM OLD."validUntil"
       OR NEW."sentAt" IS DISTINCT FROM OLD."sentAt" OR NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt" OR NEW."approvalNote" IS DISTINCT FROM OLD."approvalNote"
       OR NEW."pricedByUserIds" IS DISTINCT FROM OLD."pricedByUserIds" OR NEW."approvedSingleHolder" IS DISTINCT FROM OLD."approvedSingleHolder" OR NEW."firstApprovedByUserId" IS DISTINCT FROM OLD."firstApprovedByUserId" THEN
      RAISE EXCEPTION 'What a sent proposal says cannot change; make a new proposal instead.' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
