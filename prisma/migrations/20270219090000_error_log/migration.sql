-- Phase B part 2: the error log (docs/plans/error-log.md). Additive only: one new table, nothing existing is altered or read differently.
-- It holds no free text (never an error message): the kind, the problem code and its fixed title, where it came from, and a one-way fingerprint, counted per person per day.

CREATE TABLE "ErrorLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT,
    "permission" TEXT,
    "fingerprint" TEXT NOT NULL,
    "detail" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErrorLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ErrorLog_organizationId_userId_day_fingerprint_key" ON "ErrorLog"("organizationId", "userId", "day", "fingerprint");
CREATE INDEX "ErrorLog_organizationId_lastSeenAt_idx" ON "ErrorLog"("organizationId", "lastSeenAt");

ALTER TABLE "ErrorLog" ADD CONSTRAINT "ErrorLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- the database refuses what the service already refuses
ALTER TABLE "ErrorLog" ADD CONSTRAINT "ErrorLog_count_check" CHECK ("count" >= 1);
ALTER TABLE "ErrorLog" ADD CONSTRAINT "ErrorLog_kind_check" CHECK ("kind" IN ('BUSINESS', 'INPUT', 'DUPLICATE', 'PERMISSION', 'UNEXPECTED'));
