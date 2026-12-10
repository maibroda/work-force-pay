-- D8 foundation (docs/plans/d8-foundation.md, slices D8-2 and D8-3): the company's data keys, and the columns that hold a sealed national ID number and the keyed hashes used to find duplicates.
-- ADDITIVE ONLY: one new type, one new table (with its indexes, foreign key and two triggers) and seven new NULLABLE columns on "Employee" with two indexes. Nothing existing is dropped, altered or
-- rewritten, and no existing row is touched. The existing bank, tax and pension columns are NOT changed in this step: sealing them is a later slice (D8-5).

CREATE TYPE "DataKeyStatus" AS ENUM ('ACTIVE', 'RETIRED', 'DESTROYED');

CREATE TABLE "OrganizationDataKey" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "wrappedEnc" TEXT NOT NULL,
    "wrappedMac" TEXT NOT NULL,
    "status" "DataKeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),
    "destroyedAt" TIMESTAMP(3),

    CONSTRAINT "OrganizationDataKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OrganizationDataKey_organizationId_version_key" ON "OrganizationDataKey"("organizationId", "version");
CREATE INDEX "OrganizationDataKey_organizationId_status_idx" ON "OrganizationDataKey"("organizationId", "status");

ALTER TABLE "OrganizationDataKey" ADD CONSTRAINT "OrganizationDataKey_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only one key may be in use for a company at a time, whatever the application does.
CREATE UNIQUE INDEX "OrganizationDataKey_one_active" ON "OrganizationDataKey"("organizationId") WHERE "status" = 'ACTIVE';

-- A key row is never deleted, and its wrapped keys are never rewritten, except to destroy them (the company's exit: the values sealed with them can then never be read again).
CREATE FUNCTION "organization_data_key_protect"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A data key cannot be deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."version" <> OLD."version" THEN
    RAISE EXCEPTION 'A data key cannot be moved to another company or renumbered.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."wrappedEnc" <> OLD."wrappedEnc" OR NEW."wrappedMac" <> OLD."wrappedMac") AND NEW."status" <> 'DESTROYED' THEN
    RAISE EXCEPTION 'A data key cannot be rewritten, only destroyed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'DESTROYED' AND NEW."status" <> 'DESTROYED' THEN
    RAISE EXCEPTION 'A destroyed data key cannot come back.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "OrganizationDataKey_protect" BEFORE UPDATE OR DELETE ON "OrganizationDataKey" FOR EACH ROW EXECUTE FUNCTION "organization_data_key_protect"();

-- The sealed national ID number, the keyed hashes (exact matching only) and the last four characters kept for display. All empty until something writes them.
ALTER TABLE "Employee"
  ADD COLUMN "ninEnc" TEXT,
  ADD COLUMN "ninHash" TEXT,
  ADD COLUMN "ninLast4" TEXT,
  ADD COLUMN "accountNumberHash" TEXT,
  ADD COLUMN "accountNumberLast4" TEXT,
  ADD COLUMN "taxIdHash" TEXT,
  ADD COLUMN "pensionPinHash" TEXT;

CREATE INDEX "Employee_organizationId_ninHash_idx" ON "Employee"("organizationId", "ninHash");
CREATE INDEX "Employee_organizationId_accountNumberHash_idx" ON "Employee"("organizationId", "accountNumberHash");
