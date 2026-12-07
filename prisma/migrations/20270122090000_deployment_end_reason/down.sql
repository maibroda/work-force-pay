-- Reverses 20270122090000_deployment_end_reason: removes the end reason and the replacement link from deployments.
-- DESTRUCTIVE ONCE USED: every recorded end reason and every "replaced by" link is LOST. Rows kept as one-day replaced records stay in the table (they would then look like ordinary one-day deployments that overlap the new one on that day), so run this only on a database that is being rolled back as a whole.
-- Nothing that existed before the migration is touched.

ALTER TABLE "Deployment" DROP COLUMN "endReason", DROP COLUMN "replacedByDeploymentId";

DROP TYPE "DeploymentEndReason";
