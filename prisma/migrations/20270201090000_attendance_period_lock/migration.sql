-- D7, slice 2: the attendance-period lock. One new table and one switch on Organization. Additive only: no existing row is changed, and the switch defaults to OFF.
-- A lock stops a client's attendance for a finished month from being added to, corrected, approved, withdrawn or taken by leave. It changes no pay and no invoice.
-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "attendanceLockEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AttendancePeriodLock" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedBy" TEXT NOT NULL,
    "lockedByUserId" TEXT NOT NULL,
    "dayCount" INTEGER NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "releasedBy" TEXT,
    "releasedByUserId" TEXT,
    "releaseReason" TEXT,

    CONSTRAINT "AttendancePeriodLock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendancePeriodLock_organizationId_month_idx" ON "AttendancePeriodLock"("organizationId", "month");

-- CreateIndex
CREATE INDEX "AttendancePeriodLock_organizationId_clientId_month_idx" ON "AttendancePeriodLock"("organizationId", "clientId", "month");

-- Only one live lock for a client and month (a released lock does not count; a month can be locked again). Prisma cannot express a partial index, so it lives here only.
CREATE UNIQUE INDEX "AttendancePeriodLock_one_live_key" ON "AttendancePeriodLock"("organizationId", "clientId", "month") WHERE "releasedAt" IS NULL;

-- AddForeignKey (a lock cannot lose its company or its client)
ALTER TABLE "AttendancePeriodLock" ADD CONSTRAINT "AttendancePeriodLock_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePeriodLock" ADD CONSTRAINT "AttendancePeriodLock_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The month is stored as its first day; a lock covers at least one day.
ALTER TABLE "AttendancePeriodLock" ADD CONSTRAINT "AttendancePeriodLock_month_check" CHECK (date_trunc('month', "month") = "month");
ALTER TABLE "AttendancePeriodLock" ADD CONSTRAINT "AttendancePeriodLock_days_check" CHECK ("dayCount" >= 1);

-- A release has who, when and why, all together or not at all; the reason is 3 to 500 characters.
ALTER TABLE "AttendancePeriodLock" ADD CONSTRAINT "AttendancePeriodLock_release_check" CHECK (
  ("releasedAt" IS NULL AND "releasedBy" IS NULL AND "releasedByUserId" IS NULL AND "releaseReason" IS NULL)
  OR ("releasedAt" IS NOT NULL AND "releasedBy" IS NOT NULL AND "releasedByUserId" IS NOT NULL AND "releaseReason" IS NOT NULL AND char_length(btrim("releaseReason")) BETWEEN 3 AND 500)
);

-- Kept for the record: a lock is never deleted, and the only change allowed is to release a live lock once (nothing else on the row may change with it).
CREATE FUNCTION wfp_attendance_lock_protect() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'An attendance lock is kept for the record and cannot be deleted. Release it with a reason instead.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."releasedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'A released attendance lock cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."organizationId" <> OLD."organizationId" OR NEW."clientId" <> OLD."clientId" OR NEW."month" <> OLD."month"
     OR NEW."lockedAt" <> OLD."lockedAt" OR NEW."lockedBy" <> OLD."lockedBy" OR NEW."lockedByUserId" <> OLD."lockedByUserId" OR NEW."dayCount" <> OLD."dayCount" THEN
    RAISE EXCEPTION 'An attendance lock can only be released; nothing else about it can change.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER wfp_attendance_lock_protected
  BEFORE UPDATE OR DELETE ON "AttendancePeriodLock"
  FOR EACH ROW EXECUTE FUNCTION wfp_attendance_lock_protect();
