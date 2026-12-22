-- Reverses 20270225090000_survey_rewrite_at_close: drops the column that records when a survey was rewritten. Only that record is lost; no answer or code is touched, and a later rewrite of the
-- same survey does no harm. No safety stop is needed.
ALTER TABLE "Survey" DROP COLUMN "answersRewrittenAt";
