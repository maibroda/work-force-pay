-- Reverses 20270206090000_field_encryption_foundation: removes the data-key table (with its triggers, function and type) and the seven columns and two indexes added to "Employee".
-- DESTRUCTIVE ONCE USED: every company data key is LOST, so anything sealed with those keys can never be read again, and every stored sealed NIN, hash and last-four is lost.
-- Do not run it on a database that holds sealed values unless the values are first unsealed (or the database is being rolled back as a whole from a backup).

DROP INDEX "Employee_organizationId_accountNumberHash_idx";
DROP INDEX "Employee_organizationId_ninHash_idx";
ALTER TABLE "Employee"
  DROP COLUMN "pensionPinHash",
  DROP COLUMN "taxIdHash",
  DROP COLUMN "accountNumberLast4",
  DROP COLUMN "accountNumberHash",
  DROP COLUMN "ninLast4",
  DROP COLUMN "ninHash",
  DROP COLUMN "ninEnc";

DROP TRIGGER "OrganizationDataKey_protect" ON "OrganizationDataKey";
DROP FUNCTION "organization_data_key_protect"();
DROP TABLE "OrganizationDataKey";
DROP TYPE "DataKeyStatus";
