-- Audit gap G9: a same-day replacement of a deployment is kept as an ended record instead of being deleted.
-- Additive only: one new type and two optional columns on "Deployment". Existing rows keep NULL in both and behave exactly as before.
CREATE TYPE "DeploymentEndReason" AS ENUM ('REPLACED_SAME_DAY', 'ABSENT', 'RESIGNED', 'CLIENT_REQUEST');

ALTER TABLE "Deployment"
  ADD COLUMN "endReason" "DeploymentEndReason",
  ADD COLUMN "replacedByDeploymentId" TEXT;
