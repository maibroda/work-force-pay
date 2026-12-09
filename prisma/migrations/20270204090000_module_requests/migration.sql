-- People Suite step S2: a company administrator can ASK for a module. A request changes nothing by itself.
-- ADDITIVE ONLY: one new table, its indexes and one foreign key. Nothing existing is dropped, altered or rewritten, and no existing row is touched.

CREATE TABLE "ModuleRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "moduleKey" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "decidedByUserId" TEXT,
    "decisionNote" TEXT,

    CONSTRAINT "ModuleRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ModuleRequest_organizationId_status_idx" ON "ModuleRequest"("organizationId", "status");
CREATE INDEX "ModuleRequest_status_createdAt_idx" ON "ModuleRequest"("status", "createdAt");

ALTER TABLE "ModuleRequest" ADD CONSTRAINT "ModuleRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only one request per company and module may be waiting at a time, whatever the application does.
CREATE UNIQUE INDEX "ModuleRequest_one_pending" ON "ModuleRequest"("organizationId", "moduleKey") WHERE "status" = 'PENDING';

-- A request is a record of what was asked and decided: a status and a decision may be written, but a request is never deleted.
CREATE FUNCTION "module_request_no_delete"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A module request cannot be deleted.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ModuleRequest_no_delete" BEFORE DELETE ON "ModuleRequest" FOR EACH ROW EXECUTE FUNCTION "module_request_no_delete"();
