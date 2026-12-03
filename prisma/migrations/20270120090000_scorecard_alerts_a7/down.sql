-- Reverses 20270120090000_scorecard_alerts_a7. DESTRUCTIVE once used: it deletes every analytics alert (with its owner, due day and note) and every frozen scorecard month. Take a backup first if any have been used.

DROP TABLE "AnalyticsAlert";
DROP TABLE "ScorecardSnapshot";
DROP TYPE "AnalyticsAlertStatus";
