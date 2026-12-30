-- Notification history (docs/plans/admin-approvals-steps-2-5.md, step 2). Adds one table; changes no existing data.
CREATE TABLE "ApprovalNotification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "queue" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "href" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "ApprovalNotification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApprovalNotification_userId_leftAt_idx" ON "ApprovalNotification"("userId", "leftAt");
CREATE INDEX "ApprovalNotification_organizationId_idx" ON "ApprovalNotification"("organizationId");
-- one open row per person and record: two checks at the same moment cannot make a duplicate
CREATE UNIQUE INDEX "ApprovalNotification_one_open" ON "ApprovalNotification"("userId", "queue", "recordId") WHERE "leftAt" IS NULL;

ALTER TABLE "ApprovalNotification" ADD CONSTRAINT "ApprovalNotification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ApprovalNotification" ENABLE ROW LEVEL SECURITY;
