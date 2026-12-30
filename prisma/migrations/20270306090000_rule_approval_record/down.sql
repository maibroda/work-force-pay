-- Reverses 20270306090000_rule_approval_record. It refuses to run once an NHF rate has been put forward: the release and its signatures are a record of who approved what.
-- Dropping the two columns loses the jurisdiction and employee category typed on later releases.

-- One transaction, so that a refusal below undoes the whole script however it is run.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "RuleRelease" WHERE "kind"::text = 'NHF') THEN
    RAISE EXCEPTION 'An NHF rate has been put forward for signing. Leave this migration in place.';
  END IF;
END $$;

ALTER TABLE "RuleRelease" DROP COLUMN "jurisdiction";
ALTER TABLE "RuleRelease" DROP COLUMN "category";

-- a value cannot be removed from a type: make the type again without it
ALTER TYPE "RuleKind" RENAME TO "RuleKind_old";
CREATE TYPE "RuleKind" AS ENUM ('TAX', 'PENSION', 'EMPLOYER_COST', 'MINIMUM_WAGE');
ALTER TABLE "RuleRelease" ALTER COLUMN "kind" TYPE "RuleKind" USING ("kind"::text::"RuleKind");
DROP TYPE "RuleKind_old";

COMMIT;
