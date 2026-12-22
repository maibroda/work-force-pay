-- Reverses 20270217090000_minimum_wage_rule: removes the minimum wage rule tables, the company setting and the MINIMUM_WAGE rule kind.
-- DESTRUCTIVE ONCE USED, so it REFUSES to run while anything would be lost: any minimum wage rule, any release of that kind, or any company that switched the setting OFF.
-- Take a backup and decide what to do with those first; this script never deletes them.

-- One transaction, so that a refusal below undoes the whole script however it is run: plain `psql -f` carries on after an error.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "MinimumWageRule") THEN
    RAISE EXCEPTION 'Minimum wage rules exist. Back them up and remove them deliberately first: this script will not delete a statutory rule.';
  END IF;
  IF EXISTS (SELECT 1 FROM "RuleRelease" WHERE "kind"::text = 'MINIMUM_WAGE') THEN
    RAISE EXCEPTION 'Minimum wage releases exist (they carry the signatures of HR and Finance). Back them up and remove them deliberately first.';
  END IF;
  IF EXISTS (SELECT 1 FROM "Organization" WHERE "minimumWageApplies" = false) THEN
    RAISE EXCEPTION 'Some companies switched the minimum wage OFF. Dropping the setting would silently switch it back on for them: record and review those decisions first.';
  END IF;
END $$;

DROP TABLE "MinimumWageStateAmount";
DROP TABLE "MinimumWageRule";
ALTER TABLE "Organization" DROP COLUMN "minimumWageApplies";

-- a value cannot be removed from a type: make the type again without it
ALTER TYPE "RuleKind" RENAME TO "RuleKind_old";
CREATE TYPE "RuleKind" AS ENUM ('TAX', 'PENSION', 'EMPLOYER_COST');
ALTER TABLE "RuleRelease" ALTER COLUMN "kind" TYPE "RuleKind" USING ("kind"::text::"RuleKind");
DROP TYPE "RuleKind_old";

COMMIT;
