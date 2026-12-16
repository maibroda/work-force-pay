-- The Nigeria 2026 starter pack, staged as DRAFT and UNVERIFIED (docs/plans/nigeria-2026-draft-pack.md). Additive only: one new table. No existing table, row, rule or lookup is altered or read differently.
-- It is NOT a rule table: no payroll or verification lookup reads it, so a draft can never decide any pay. Activating a draft creates the real rule through the existing audited creator.

CREATE TABLE "StatutoryPackDraft" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "packCode" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "payload" JSONB NOT NULL,
    "loadedBy" TEXT NOT NULL,
    "loadedByUserId" TEXT NOT NULL,
    "loadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedBy" TEXT,
    "verifiedOn" DATE,
    "verifiedSource" TEXT,
    "activatedAt" TIMESTAMP(3),
    "activatedByUserId" TEXT,
    "activatedRuleId" TEXT,

    CONSTRAINT "StatutoryPackDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StatutoryPackDraft_organizationId_packCode_kind_key" ON "StatutoryPackDraft"("organizationId", "packCode", "kind");

ALTER TABLE "StatutoryPackDraft" ADD CONSTRAINT "StatutoryPackDraft_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- the database refuses what the service already refuses
ALTER TABLE "StatutoryPackDraft" ADD CONSTRAINT "StatutoryPackDraft_kind_check" CHECK ("kind" IN ('TAX', 'PENSION', 'PAYROLL', 'EMPLOYER_COST'));
ALTER TABLE "StatutoryPackDraft" ADD CONSTRAINT "StatutoryPackDraft_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVATED'));
-- an activated draft says who verified it, on what date, against what source, and which rule it created; a draft says none of that
ALTER TABLE "StatutoryPackDraft" ADD CONSTRAINT "StatutoryPackDraft_activation_check" CHECK (
  ("status" = 'DRAFT' AND "verifiedBy" IS NULL AND "verifiedOn" IS NULL AND "verifiedSource" IS NULL AND "activatedAt" IS NULL AND "activatedRuleId" IS NULL)
  OR ("status" = 'ACTIVATED' AND "verifiedBy" IS NOT NULL AND "verifiedOn" IS NOT NULL AND "verifiedSource" IS NOT NULL AND "activatedAt" IS NOT NULL AND "activatedRuleId" IS NOT NULL)
);
