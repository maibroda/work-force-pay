-- Reverses 20270118090000_recruitment_a4. DESTRUCTIVE once used: it deletes every recruitment cost line and every metric target, and drops the 'accepted on' day from offers
-- (the day the answer was recorded, respondedAt, stays). Take a backup first if any of those have been entered.

DROP TABLE "MetricTarget";
DROP TABLE "RecruitmentCostLine";
ALTER TABLE "JobOffer" DROP COLUMN "acceptedOn";
DROP TYPE "RecruitmentCostCategory";
