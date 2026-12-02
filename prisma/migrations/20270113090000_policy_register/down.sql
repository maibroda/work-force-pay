-- Reverses 20270113090000_policy_register: removes the register of the seven payroll policies, every review record and its evidence, the founder decisions, and the grants for recording a review.
-- DESTRUCTIVE once it has been used: every recorded review, piece of evidence, founder decision and grant is LOST (the audit log keeps the ids, outcomes and dates). Run it only on a database that is being rolled back as a whole, after a backup if any review has been recorded. Nothing that existed before is touched.

DROP TABLE "FounderPolicyDecision";
DROP TABLE "PolicyReviewEvidence";
DROP TABLE "PolicyReview";
DROP TABLE "PayrollPolicy";
DROP TABLE "UserPolicyGrant";
DROP TYPE "PolicyReviewOutcome";
DROP TYPE "FounderDecisionKind";
DROP TYPE "PolicyCapability";
