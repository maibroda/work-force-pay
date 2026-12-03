-- Reverses 20270117090000_survey_engagement_a2: removes the action tracker, the state and site columns and the NPS question kind and the state and site breakdowns.
-- DESTRUCTIVE once it has been used: every survey action is LOST; every 0 to 10 question and its answers are DELETED (the audit log keeps the ids and counts); a survey broken down by state or site goes back to being broken down by role (its results are recomputed from what remains, and a result already kept after the raw answers were deleted keeps its stored figures but only the role view is shown).
-- Run it only on a database that is being rolled back as a whole, and after a backup if any survey with an eNPS question, a state or site breakdown, or an action exists. Nothing that existed before is touched.

DROP TABLE "SurveyAction";
DROP TYPE "SurveyActionStatus";

ALTER TABLE "SurveyResponse" DROP COLUMN "stateCode", DROP COLUMN "siteId";
ALTER TABLE "SurveyAccessCode" DROP COLUMN "stateCode", DROP COLUMN "siteId";

DELETE FROM "SurveyAnswer" WHERE "questionId" IN (SELECT "id" FROM "SurveyQuestion" WHERE "kind" = 'NPS');
DELETE FROM "SurveyQuestion" WHERE "kind" = 'NPS';
ALTER TYPE "SurveyQuestionKind" RENAME TO "SurveyQuestionKind_old";
CREATE TYPE "SurveyQuestionKind" AS ENUM ('SCALE', 'COMMENT');
ALTER TABLE "SurveyQuestion" ALTER COLUMN "kind" TYPE "SurveyQuestionKind" USING ("kind"::text::"SurveyQuestionKind");
DROP TYPE "SurveyQuestionKind_old";

UPDATE "Survey" SET "breakdownBy" = 'ROLE' WHERE "breakdownBy" IN ('STATE', 'SITE');
ALTER TYPE "SurveyBreakdown" RENAME TO "SurveyBreakdown_old";
CREATE TYPE "SurveyBreakdown" AS ENUM ('ROLE', 'DEPARTMENT');
ALTER TABLE "Survey" ALTER COLUMN "breakdownBy" DROP DEFAULT;
ALTER TABLE "Survey" ALTER COLUMN "breakdownBy" TYPE "SurveyBreakdown" USING ("breakdownBy"::text::"SurveyBreakdown");
ALTER TABLE "Survey" ALTER COLUMN "breakdownBy" SET DEFAULT 'ROLE';
DROP TYPE "SurveyBreakdown_old";
