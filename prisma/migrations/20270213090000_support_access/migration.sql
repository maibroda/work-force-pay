-- Payroll controls P3: break-glass support access. A platform person may look at ONE company's records, read only, in named areas, for 1 to 24 hours, after that company's Company
-- Administrator says yes. See docs/plans/payroll-controls-p3-break-glass-design.md.
-- ADDITIVE ONLY: two new tables, their indexes, checks and foreign keys, and one trigger. Nothing existing is dropped, altered or rewritten, and no existing row is touched. No pay figure, tax,
-- deduction, payroll status, permission or role value changes.

CREATE TABLE "SupportAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supportUserId" TEXT NOT NULL,
    "supportName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "areas" TEXT[],
    "requestedHours" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorisedByUserId" TEXT,
    "authorisedBy" TEXT,
    "authorisedAt" TIMESTAMP(3),
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "closedByUserId" TEXT,
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3),
    "closeReason" TEXT,

    CONSTRAINT "SupportAccessGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportAccessGrant_organizationId_status_idx" ON "SupportAccessGrant"("organizationId", "status");
CREATE INDEX "SupportAccessGrant_supportUserId_organizationId_idx" ON "SupportAccessGrant"("supportUserId", "organizationId");

ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_supportUserId_fkey" FOREIGN KEY ("supportUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The rules, held by the database as well as the application: a status from the list; a written reason; at least one area and only the six named ones; 1 to 24 whole hours; a window of at
-- most 24 hours that ends after it starts; an authoriser who is not the person who asked; and an ACTIVE or closed-after-active grant always says who allowed it and when.
ALTER TABLE "SupportAccessGrant"
  ADD CONSTRAINT "SupportAccessGrant_status_check" CHECK ("status" IN ('REQUESTED', 'ACTIVE', 'DECLINED', 'REVOKED', 'ENDED_EARLY')),
  ADD CONSTRAINT "SupportAccessGrant_reason_check" CHECK (char_length(btrim("reason")) >= 20),
  ADD CONSTRAINT "SupportAccessGrant_areas_check" CHECK (cardinality("areas") >= 1 AND "areas" <@ ARRAY['EMPLOYEES', 'PAYROLL', 'ATTENDANCE_INPUTS', 'LEAVE', 'SETTINGS', 'AUDIT']::TEXT[]),
  ADD CONSTRAINT "SupportAccessGrant_hours_check" CHECK ("requestedHours" BETWEEN 1 AND 24),
  ADD CONSTRAINT "SupportAccessGrant_window_check" CHECK (("startsAt" IS NULL AND "endsAt" IS NULL) OR ("startsAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "endsAt" > "startsAt" AND "endsAt" <= "startsAt" + INTERVAL '24 hours')),
  ADD CONSTRAINT "SupportAccessGrant_authoriser_check" CHECK ("authorisedByUserId" IS NULL OR "authorisedByUserId" <> "supportUserId"),
  ADD CONSTRAINT "SupportAccessGrant_active_check" CHECK ("status" NOT IN ('ACTIVE', 'REVOKED', 'ENDED_EARLY') OR ("authorisedByUserId" IS NOT NULL AND "authorisedAt" IS NOT NULL AND "startsAt" IS NOT NULL)),
  ADD CONSTRAINT "SupportAccessGrant_closed_check" CHECK ("status" NOT IN ('DECLINED', 'REVOKED', 'ENDED_EARLY') OR ("closedAt" IS NOT NULL AND "closedByUserId" IS NOT NULL));

CREATE TABLE "SupportAccessEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "path" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportAccessEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportAccessEvent_grantId_createdAt_idx" ON "SupportAccessEvent"("grantId", "createdAt");
CREATE INDEX "SupportAccessEvent_organizationId_idx" ON "SupportAccessEvent"("organizationId");

ALTER TABLE "SupportAccessEvent" ADD CONSTRAINT "SupportAccessEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupportAccessEvent" ADD CONSTRAINT "SupportAccessEvent_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "SupportAccessGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupportAccessEvent" ADD CONSTRAINT "SupportAccessEvent_kind_check" CHECK ("kind" IN ('ENTERED', 'PAGE', 'ACTION', 'REFUSED_WRITE', 'REFUSED_EXPIRED'));

-- The access record is append-only: a row can be added, never changed or removed, whoever is connected to the database. (TRUNCATE is not intercepted, so the seed script's full reset of a
-- disposable database still works.)
CREATE FUNCTION "support_access_event_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A support access record cannot be changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "SupportAccessEvent_append_only" BEFORE UPDATE OR DELETE ON "SupportAccessEvent" FOR EACH ROW EXECUTE FUNCTION "support_access_event_append_only"();
