-- Legal governance, piece G3 (docs/plans/legal-governance-g3-explain-back.md): the values a review approved, kept with the review so the activation gate can compare them with what a company has configured.
-- One nullable column. Nothing already stored is changed: every earlier review keeps NULL, and a review without values does not open the gate.

-- AlterTable
ALTER TABLE "PolicyReview" ADD COLUMN "approvedValues" JSONB;
