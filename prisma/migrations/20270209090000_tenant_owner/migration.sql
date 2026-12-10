-- Payroll governance step 3a: the Tenant Owner.
-- Additive only: one new table. No existing row or table is changed. The owner is a DESIGNATION held by one active Company Administrator (not a new role, no new enum
-- value) and grants no payroll right. A company has no owner until one is designated, so nothing changes for any company by this migration.


-- CreateTable
CREATE TABLE "TenantOwnerDesignation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "current" BOOLEAN,
    "designatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "designatedBy" TEXT NOT NULL,
    "designatedByUserId" TEXT NOT NULL,
    "confirmation" TEXT NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    "endedByUserId" TEXT,
    "endKind" TEXT,
    "endReason" TEXT,

    CONSTRAINT "TenantOwnerDesignation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TenantOwnerDesignation_organizationId_designatedAt_idx" ON "TenantOwnerDesignation"("organizationId", "designatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TenantOwnerDesignation_organizationId_current_key" ON "TenantOwnerDesignation"("organizationId", "current");

-- AddForeignKey
ALTER TABLE "TenantOwnerDesignation" ADD CONSTRAINT "TenantOwnerDesignation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantOwnerDesignation" ADD CONSTRAINT "TenantOwnerDesignation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The history of who owned the company is never deleted or rewritten. A row may only be ENDED (current true to null, with who, when, how and why); who was designated, by whom,
-- when and on what confirmation can never change, and an ended row can never change again.
CREATE FUNCTION "tenant_owner_designation_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A Tenant Owner designation cannot be removed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."current" IS NULL THEN
    RAISE EXCEPTION 'An ended Tenant Owner designation cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."userId" <> OLD."userId" OR NEW."designatedAt" <> OLD."designatedAt"
     OR NEW."designatedBy" <> OLD."designatedBy" OR NEW."designatedByUserId" <> OLD."designatedByUserId" OR NEW."confirmation" <> OLD."confirmation" THEN
    RAISE EXCEPTION 'Who was designated Tenant Owner, by whom and when cannot be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TenantOwnerDesignation_guard" BEFORE UPDATE OR DELETE ON "TenantOwnerDesignation" FOR EACH ROW EXECUTE FUNCTION "tenant_owner_designation_guard"();
