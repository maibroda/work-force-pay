# Plan: a database guard against overlapping versions (part 2 of docs/plans/version-tables-ties.md)

Status: PLAN ONLY, 2026-12-18. Nothing is built. No migration is written. No production or dev data was touched (the experiment below ran on a scratch test database, `workforcepay_test_vdb`, with SQL kept outside the repo; it is not a repo migration).
Founder's answer 4 on part 1 was "later, with its own plan and go, and only after checking the host supports it". This is that plan.

Requirement IDs touched: statutory settings are data (rule 3), migrations (rule 7), tests first (rule 4), honesty (rule 15).

## 1. What was found (read-only, plus one scratch experiment)

**What the guard would be.** Part 1 made every read give one answer when two versions are in force on the same day. This part would make the database refuse to *store* two approved versions in force on the same days for the same thing. In PostgreSQL this is an "exclusion constraint" on a date range, and it needs the `btree_gist` extension so that "same company" (an equality) and "overlapping dates" can sit in one constraint.

**Does the host support it? Partly checked.**
- Local Docker database (PostgreSQL 16.15): `btree_gist` 1.7 is available, and it is marked *trusted*, which means a database owner can install it without superuser rights. The experiment installed it without trouble.
- The repo has never created an extension or an exclusion constraint, and `docs/data-protection-policy.md` still says the hosting and database provider is "TBD".
- The two hosts the founder's tools point at both list it in their public documentation (Render: supported on PostgreSQL 13 and later; Supabase: listed in its extension catalogue). **I read documentation only. I did not test either host**, and I did not touch the hosted Supabase database found earlier. The claim "the host supports it" stays unproven until the host is chosen and `CREATE EXTENSION btree_gist` is run on it.

**Prisma.** I applied ten constraints and one index to a scratch database and ran `prisma migrate diff` against `schema.prisma`: the difference was empty, so Prisma ignores these constraints and `migrate deploy` is unaffected. (The schema cannot describe them, so the migration SQL is the only record of them, and the data dictionary should say so.)

**The experiment (scratch database, full suite, the whole 6,685 tests).**
- First draft of the guards counted waiting (PENDING) proposals as well as approved rows: **29 tests failed and 33 were skipped** (20 files). Most of the extra failures were *ordinary application flows*: a proposal is saved open-ended next to the approved version it will replace, so counting it is wrong. **The guards must cover APPROVED rows only** (for tables that have a status).
- Second draft (approved rows only), re-running only the 20 files that had failed: **16 files still fail; 18 tests fail, and 5 of those files fail in their setup and so hide 33 more tests** (they pass or fail as a group once the setup is fixed). The other 522 files passed in the first, stricter, draft, so they pass in the second too (a weaker guard refuses less).
- I did not re-run the whole suite on the second draft, only those 20 files.

**Why the remaining tests fail (23 items = 18 tests + 5 setup failures), by what the test does, not by an application fault:**

| Kind | Items | What it is |
|---|---|---|
| A. A tie or overlap built on purpose | 9 | `statutory-version-tie` (5) and `personal-pay-rate-on-date` (2) from part 1; `rate-tie-pay-figure` (1, from #407/#410); `hourly-payroll-run` "two approved rates in force at the same level" (1). They write two rows in force on the same day to prove the *read* copes. With the guard the second row cannot exist, so they can no longer be written this way. |
| B. A fixture that writes an overlapping row straight into the table | 14 | `hourly-average-gross`, `hourly-contract-leave-pct`, `hourly-leave-basic`, `hourly-leave-percent`, `hourly-reports-allowances` (5, in setup, a second payroll rule beside the open one), `hourly-minimum-pay` (2), `policy-values` (1), `launch-readiness` (1), `minimum-wage-status` (1), `paye-timing` (1), `rule-library` (2), `verified-settings-gate` (1). The application itself would have end-dated the earlier version first; the test inserts directly and does not. |

I read the fixture of five of the B items (`verified-settings-gate`, `launch-readiness`, `hourly-leave-basic`, and the two `rule-library` tests) and they are all direct inserts beside an open-ended seeded version. The rest of B is classified from the constraint named in the error and the test name; **step 1 below confirms each one**. No application flow I ran was broken by the approved-only guard: propose, approve, end-the-previous-day and library publishing all passed.

## 2. What exists today to reuse (rule 1)

- Every write path already refuses an overlap in code (`overlappingVersion`, `assertFillFits`, `ruleProblems`, `rateProblems`, "already starts on or after this date"), and end-dates the previous open version *before* inserting the new one. That order is exactly what an immediate (non-deferred) constraint needs.
- Part 1's `newestStartFirst()` and `latestStarting` stay as the second line of defence for rows that pre-date the guard.
- Migration habits: one folder per migration with `migration.sql` and `down.sql`, rehearsed on a scratch copy; `ledger-integrity.ts` is the only place that uses a stronger transaction level today.

## 3. Options (recommended first)

**Option 1 (recommended): wait until the host is chosen, then build the guard.** The remaining risk after part 1 is small: normal data has no overlaps (the dev database has none), the application refuses them on entry, and every read now gives the same answer if one ever slips in. What the guard would still add is (a) catching two people entering at the same moment, and (b) catching rows written outside the application. It costs a database extension that no host has been tested for, and it forces 23 tests to change. Doing it once the host is known avoids building on an assumption.

**Option 2: build it now.** Strongest protection soonest, but on an untested host assumption, and it needs your explicit approval to change the 23 tests (rule 4: I never weaken or delete a test; changing a fixture so it ends the earlier version first keeps the assertion, but a test that *builds a tie on purpose* cannot keep building it).

**Option 3: a cheaper partial step without the extension.** Take a per-company lock while a version is entered, so two simultaneous entries run one after the other and the second sees the first. It closes only (a), not (b), needs no migration and no test change, but it does not stop a bad row written outside the application.

## 4. If it is built: the design (tested in the scratch experiment)

One migration, additive, reversible, with a `down.sql` that only drops the constraints (it leaves the extension in place, since dropping it could break another database object).

| Table | Same thing = | Counted rows |
|---|---|---|
| TaxRule | company | `active` rows |
| PensionRule, PayrollRule, EmployerCostRule, MinimumWageRule | company | all |
| BillingRule | company + service type + contract (blank counts as blank) | APPROVED |
| TaxRate | tax code | APPROVED |
| ContractPayBasis | company + contract | APPROVED |
| HourlyRate | company + level + employee + contract + category (blank counts as blank) | APPROVED |
| EmployeePayRate | company + employee | all |
| EmployeeCompensationType (has a start date only) | company + employee: one record per start day, a plain unique index, no extension needed | APPROVED |

Dates are compared as whole days with both ends counted (`daterange(from, to, '[]')`, an open end is unbounded), the same rule as `rangesOverlap` in the code. Not covered (they already have a unique key): `SoftwarePriceBook`, `MetricTarget`.

**Before it is applied anywhere**, a check must show zero existing overlaps in that database, because the migration fails on a database that already has one. The check is a self-join per table; it passed on the dev database in the part 1 audit (0 overlaps), and it must be run again, and shown to you, on any database before the go.

**Worked example (invented figures, not a rate).** A company has VAT version A, 1 January 2027 to 31 December 2027, approved. Someone tries to approve version B starting 1 July 2027, open-ended, without ending A. The two overlap from 1 July to 31 December. Today the application refuses it in code; two people doing it at the same moment could both pass that check. With the guard, the second saved row is refused by the database with "conflicting key value violates exclusion constraint", whatever the application did.

## 5. Tests first (if built; they must fail before the migration and pass after)

- For each of the ten guarded tables: an overlapping approved pair is refused; an adjacent pair (A ends 31 December, B starts 1 January) is accepted; a different company, tax code, contract, employee or level is accepted; a waiting or rejected row beside an approved one is accepted; a blank service type or contract is treated as a value (two company-wide billing rules overlap, one company-wide and one for a contract do not).
- Every ordinary flow (propose, approve with end-dating, library publish) still passes: the existing 4 test files of those flows are the proof.
- The migration rehearsal on a scratch copy: refused if an overlap exists (with a message naming the table), applied when clear, `down.sql` removes all of it, re-apply works.

## 6. Steps if built (small commits, branch `version-tables-db-guard`)

1. Confirm the classification of the 23 items one by one (read each fixture) and list the exact edits.
2. Tests first: the new guard tests (red).
3. Change the 14 type-B fixtures so they end the earlier version as the application does, keeping every assertion. Convert the 9 type-A tests as agreed in question 2.
4. The migration and `down.sql`; rehearse on a scratch copy.
5. Data dictionary and release note (the schema file cannot describe the constraints, so the dictionary and a comment in the migration must).
6. Full suite, typecheck, lint, CI.

## 7. What I did NOT do, and what I am unsure of

- No migration file in the repo, no commit, no change to any test or source file. The experiment SQL and logs are in my scratch folder only.
- I did not test any real host. Documentation only.
- I did not re-run the whole suite on the final approved-only variant, only the 20 files that failed on the first one; I argued the rest from the weaker rule.
- 9 of the 14 type-B items are classified from the constraint name and the test name, not from reading the fixture (5 I read).
- I did not test the two-people-at-once case itself against a database; I only saw the constraint refuse a sequential overlap.
- A constraint refuses an insert whose end is before its start with a different error ("range lower bound must be less than or equal to range upper bound"). Several existing checks already refuse that earlier, but the messages would differ in the odd case that gets through.

## 8. Questions for the founder (recommended answers first)

1. **Build the database guard now, or wait for the host?**
   a. (Recommended) Wait until the host is chosen and `btree_gist` is confirmed on it. Part 1 already makes any tie harmless.
   b. Build it now on the assumption that the host supports it.
   c. Do only the cheaper lock (Option 3) now.
   d. Never: part 1 is enough.
2. **If it is built: may I change tests?** (Recommended: yes for the 14 fixtures, where I end the earlier version first and keep every assertion; for the 9 tests that build a tie on purpose, keep the *pure* selector tests, which carry the tie-break proof, and replace the database-level ones with "the database refuses the second row", telling you which each is. I will not do this without your yes.)
3. **Which hosts should I confirm `btree_gist` on first?** (Recommended: whichever you choose first; until then I assume nothing.)

## 8a. Founder's answer (2026-12-18)

"Wait for host": answer 1a. The database guard is **not built now**. It is picked up again once the hosting provider is chosen and `btree_gist` is confirmed on it by running `CREATE EXTENSION btree_gist` there. Questions 2 and 3 are not needed until then; no test is changed, and no migration is written. When the host is chosen, this plan is re-read, step 1 (confirming the 23 items one by one) is done first, and the build needs its own "go".

## 9. Findings for the list (not to build)

- The default salary structure read (`rates.ts:39`) is unordered (carried over from part 1).
- Because the guard counts approved rows only, a waiting proposal can still sit beside an approved version; approving it is what must end the earlier one. That is the existing behaviour, and the experiment shows it works, but it relies on the application ending the earlier version first.
- Two simultaneous entries can both pass the application's own check (carried over).

## Appendix: the SQL that was tested on the scratch database (not a migration)

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "TaxRule" ADD CONSTRAINT "TaxRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&) WHERE ("active");
ALTER TABLE "PensionRule" ADD CONSTRAINT "PensionRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&);
ALTER TABLE "PayrollRule" ADD CONSTRAINT "PayrollRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&);
ALTER TABLE "EmployerCostRule" ADD CONSTRAINT "EmployerCostRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&);
ALTER TABLE "MinimumWageRule" ADD CONSTRAINT "MinimumWageRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&);

ALTER TABLE "BillingRule" ADD CONSTRAINT "BillingRule_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, (COALESCE("serviceTypeId", '')) WITH =, (COALESCE("contractId", '')) WITH =,
   daterange("effectiveFrom", "effectiveTo", '[]') WITH &&) WHERE ("status" = 'APPROVED');
ALTER TABLE "TaxRate" ADD CONSTRAINT "TaxRate_no_overlap" EXCLUDE USING gist
  ("taxCodeId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&) WHERE ("status" = 'APPROVED');
ALTER TABLE "ContractPayBasis" ADD CONSTRAINT "ContractPayBasis_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, "contractId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&)
  WHERE ("status" = 'APPROVED');
ALTER TABLE "HourlyRate" ADD CONSTRAINT "HourlyRate_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, "scope" WITH =, (COALESCE("employeeId", '')) WITH =, (COALESCE("contractId", '')) WITH =,
   (COALESCE("categoryId", '')) WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&)
  WHERE ("status" = 'APPROVED');
ALTER TABLE "EmployeePayRate" ADD CONSTRAINT "EmployeePayRate_no_overlap" EXCLUDE USING gist
  ("organizationId" WITH =, "employeeId" WITH =, daterange("effectiveFrom", "effectiveTo", '[]') WITH &&);

CREATE UNIQUE INDEX "EmployeeCompensationType_one_per_start" ON "EmployeeCompensationType" ("organizationId", "employeeId", "effectiveFrom")
  WHERE ("status" = 'APPROVED');
```
