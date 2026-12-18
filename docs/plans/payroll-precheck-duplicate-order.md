# Plan: make the duplicate finding land on the same person in the People check and in the pay run (fixing a flaky test at its cause)

**Status: plan only. Nothing is built, and no migration is needed.** Written 2026-12-18. The founder accepted all four recommended answers on 2026-12-18 (section 8). The build still waits for a separate "go".

Requirement IDs: CLAUDE.md rules 1 (read before write, no second implementation), 4 (tests first for pay and audit code, never weaken a test), 9 (scope), 14 (documentation), 15 (honesty); `docs/plans/payroll-precheck.md` (the People check must show what the run would flag, with the same codes, severity and wording).

## 1. What went wrong

On 2026-12-17 the CI check `verify` of PR #397 failed once on `tests/integration/payroll-precheck.test.ts` ("shows the same findings, with the same codes, severity and wording, as the run it precedes"): `AssertionError: DUPLICATE_BANK_ACCOUNT for EMP-000004 is in the run: expected undefined to be truthy`. A rerun of the same commit passed, `main` was green before and after, and the test passed twice alone on my machine. So it looked like a flake. It is not random noise: it is a real inconsistency in the product that the test is right to catch.

## 2. The cause (found by reading the code; not reproduced, see section 7)

When two people share a bank account, the system raises one `DUPLICATE_BANK_ACCOUNT` finding for the pair, and puts it on one of the two people. Two places do this and they choose differently:

- **The People check** (`src/server/services/payroll-precheck.ts`, lines 97-100) sorts the pair by staff number (numeric) and puts the finding on the **lowest staff number**, and the sentence lists the staff numbers in that order. Its own comment says why: "findDuplicates returns each group in no particular order".
- **The pay run** (`src/server/services/payroll.ts`, lines 1280-1283) does **not** sort. It puts the finding on `f.employees[0]` and lists the staff numbers in the order `findDuplicates` returned them.
- **`findDuplicates`** (`src/server/services/employees.ts`, line 388) reads the company's employees with `findMany` and **no `orderBy`**, so the order is whatever the database returns. PostgreSQL gives no promise about that order: it is usually the order the rows were written, but after rows are updated or deleted and the space is reused, a later row can come back first.

So when the database happens to return the higher-numbered person first, the check says "EMP-000004" and the run says the finding is on the other person (and lists the numbers the other way round, so the wording differs too). That is exactly the CI failure. The same unordered read feeds the other duplicate kinds (tax id, pension PIN, phone, same name and birth date) and the similar-name pairs.

**Who it can hurt in real use:** nobody's pay. It changes only which person a duplicate finding is attached to in a run, and the order of numbers in its sentence, so the People check and the run can disagree, and a run recalculated later can move the finding from one person to the other. For a company that reviews each finding person by person this is confusing, and the check's promise ("what it shows is what the run would flag") is not true in that case.

## 3. What exists today (read on 2026-12-18)

- `findDuplicates(ctx, onlyEmployeeIds?)` is called from three places: the People check, the pay run, and the Employees information tables (`src/app/(app)/employees/_info-table.tsx`, which only collects ids). One integration test calls it directly (`tests/integration/core.test.ts`, "suspected duplicate personnel are flagged, not deleted", which checks the kinds present, not the order).
- The check's numeric staff-number sort is written inline in `payroll-precheck.ts`. The run has no equivalent. The test of the check, which is the one that failed, already asserts the right behaviour (finding on the lowest staff number, other person has none, same wording in the run). **The test is correct and stays unchanged.**

## 4. The fix (recommended)

1. **One place decides the order.** `findDuplicates` sorts the employees it has read by staff number, numerically, before it forms any group or pair. Every group then lists its people lowest staff number first, every time. The sort uses one small pure comparator (new, in `src/lib/payroll/people-check.ts` next to `duplicateIssue`), tested on its own.
2. **The run needs no change.** `employees[0]` is then the lowest staff number, and the sentence lists the numbers in the same order as the check. `payroll.ts` is not touched.
3. **The check's own sort goes**, with its stale comment, because the shared function now does it (rule 1: no second implementation of the same ordering). Its behaviour does not change.
4. No schema change, no migration, no new permission, no change to any pay, tax or statutory figure.

## 5. Tests first (they must fail before the code changes)

- **Pure unit test** for the comparator: numeric not alphabetical (EMP-9 before EMP-10, EMP-000004 before EMP-000010), equal numbers stay equal, mixed prefixes do not crash, and it never reorders an already sorted list.
- **Integration test on `findDuplicates`**: two people share a bank account in a company of their own (`isolatedOrg`); the lower-numbered person's row is then updated several times so the database is free to return the other one first; the group must list the lower staff number first. I will try to make this fail against today's code. **If I cannot force the database to return the wrong order, I will say so plainly** and rely on the pure test plus the next point, rather than claim a proof I do not have.
- **Check and run agree:** a test of its own (not the existing one) that builds the pair, makes the run and the check both read them, and asserts they put the finding on the same person with the same sentence, for a bank-account pair and a name-similar pair.
- **Unchanged and must stay green:** `tests/integration/payroll-precheck.test.ts` (both its tests), `tests/integration/core.test.ts`, the golden datasets, and the full suite.
- **Break-it run:** take the sort out of `findDuplicates`; at least the new tests must fail.

## 6. Steps

1. Tests (pure comparator, `findDuplicates` order, check-and-run agreement) written first, run, shown failing. One commit with the comparator.
2. The sort in `findDuplicates`, the check's own sort and stale comment removed. One commit.
3. Release note and a short explain-back note (this touches the run's findings, a critical module in effect, though no pay figure). Typecheck, eslint, the full suite. One commit.

## 7. What I did NOT do, and what I am unsure of

- I have **not reproduced** the failure. The cause is inferred from the code and from the exact CI message (the check put the finding on EMP-000004, the lowest of the pair; the run had none on that person). The step in section 5 tries to prove it; if it cannot, the plan still stands because the code plainly has two different rules for the same choice.
- No other flaky test was looked for. Other `findMany` calls without an order could cause the same kind of trouble; I list that as a finding, not as work.
- No change to which finding exists, its severity or its category. No change to the explanation or override a person has already put on an old run's finding.

## 8. Founder's answers (2026-12-18: "Accept all four")

Each answer is the recommendation that was put to the founder, accepted as written. The design in section 4 already follows them.

1. **Where to fix it. ACCEPTED:** in `findDuplicates`, so every caller gets the same order. Copying the check's sort into the run would leave two copies of one rule and is not done.
2. **Which person carries the finding. ACCEPTED:** the **lowest staff number**, which is what the People check already does today. Putting it on every person in the group is not done (it would change the "people needing attention" counts).
3. **Remove the check's own sort once the shared function does it. ACCEPTED: yes.**
4. **Existing runs. ACCEPTED:** leave them as they are; only runs calculated after the fix place the finding on the lowest staff number. A recalculation of an open period may move a duplicate finding from the higher to the lower staff number; pay does not change.

## 9. Findings for the list

- Other database reads that feed comparisons or lists without an `orderBy` may have the same property; a quick search for `findMany` without `orderBy` in the payroll and People check code would show how many.
- The People check's page text says the run and the check agree; after this fix a test proves it for the duplicate finding, which is the only one that depended on database order that I found.
