-- D3, slice 3c: pairing rules for a site's rosters. IF a person with a characteristic (gender, or employee category) is planned on a shift at the site, THEN the same shift that day must have at least N other people (optionally of a second kind). One new enum and one new table.
-- Additive only: no existing table or row is changed. A site with no rows here has no pairing warnings.
-- Nothing reads this table for pay, attendance, deployments or payroll; it only feeds warnings on rosters, which never block anything.
-- CreateEnum
CREATE TYPE "PairingAttribute" AS ENUM ('GENDER', 'CATEGORY');

-- CreateTable
CREATE TABLE "BeatPairingRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "beatId" TEXT NOT NULL,
    "shiftDefinitionId" TEXT,
    "label" TEXT NOT NULL,
    "attribute" "PairingAttribute" NOT NULL,
    "attributeValue" TEXT NOT NULL,
    "minOthers" INTEGER NOT NULL,
    "otherAttribute" "PairingAttribute",
    "otherValue" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BeatPairingRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BeatPairingRule_organizationId_idx" ON "BeatPairingRule"("organizationId");

-- CreateIndex
CREATE INDEX "BeatPairingRule_beatId_idx" ON "BeatPairingRule"("beatId");

-- CreateIndex
CREATE INDEX "BeatPairingRule_shiftDefinitionId_idx" ON "BeatPairingRule"("shiftDefinitionId");

-- AddForeignKey
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "Beat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (a shift in use cannot be deleted: a rule for one shift must never quietly become a rule for every shift)
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_shiftDefinitionId_fkey" FOREIGN KEY ("shiftDefinitionId") REFERENCES "ShiftDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A label of 1 to 80 characters; 1 to 50 other people; a value is never empty; a gender is MALE or FEMALE; the second kind of person is either both set or both empty.
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_label_check" CHECK (char_length(btrim("label")) >= 1 AND char_length("label") <= 80);
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_minOthers_check" CHECK ("minOthers" >= 1 AND "minOthers" <= 50);
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_value_check" CHECK ("attributeValue" <> '' AND ("attribute" <> 'GENDER' OR "attributeValue" IN ('MALE', 'FEMALE')));
ALTER TABLE "BeatPairingRule" ADD CONSTRAINT "BeatPairingRule_other_check" CHECK (
  (("otherAttribute" IS NULL) = ("otherValue" IS NULL))
  AND ("otherValue" IS NULL OR "otherValue" <> '')
  AND ("otherAttribute" IS DISTINCT FROM 'GENDER' OR "otherValue" IN ('MALE', 'FEMALE'))
);
