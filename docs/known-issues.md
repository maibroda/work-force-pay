# Known issues

One entry per issue that is understood well enough to live with, with an owner and what would close it. Newest first.

## KI-2: survey results could change with the order the database returned people in (found 2026-12-09, FIXED in branch survey-group-order)

- **What happened:** one CI run failed `survey-engagement-a2` ("shows the site with ten or more invited on its own"): it expected Alpha Site (12 invited) and got "No group" (12, eNPS -6). It passed alone three times and in the next CI runs.
- **Cause (proven):** the combined answers of all groups too small to show were attached to the first small group, and "first" came from a database query with no order. When the people with no group came first (they can be ten or more), that row looked large enough to show, carried other groups' figures under its own name, and the group that should have shown was hidden. Feeding the same survey to the code with the database returning people in a different order reproduced the CI figures exactly.
- **Impact:** wrong figures on a survey results page, occasionally. The ten-invited, five-answers threshold still held (nothing smaller was shown on its own); the defect was the wrong group labelled and shown. Rated medium for correctness, low for privacy.
- **Fix:** a fixed group order (by name, the people with no group last) and a carrier for the combined answers that is itself too small to show. Two tests (one with a group of four) run the survey with the database returning people in three orders; both failed before and pass after. Seven survey test files, 118 tests, pass.
- **Owner:** Claude (this engagement). **Status:** fixed once merged.

## KI-1: `entitlements-jobs.test.ts` timed out in local full runs (2026-12-09 and 2026-12-10): FIXED in the test (2026-12-10)

- **What happened:** in one local full-suite run, three tests of `tests/integration/entitlements-jobs.test.ts` failed: two with "Test timed out in 120000ms" (the two that call `runDigestForAllOrgs` and `generateDueForAllOrgs`) and one with "This company already has a subscription" from the file's `twoCompanies` helper.
- **What I did (2026-12-09), no timeout raised and no test skipped:**
  - The file alone, three times: 10 of 10 pass each time, slowest test 5.0 s (limit 120 s).
  - The file after the 1,000-employee payroll scale test in the same run, so the jobs see a large company: 13 of 13 pass, slowest 2.8 s. So it is **not a slowdown that grows with data**.
  - Unit suite plus the entitlement integration files: 196 files, 2,459 tests pass.
  - CI's `verify` (the full suite on a clean machine) passes on PR 322's head commit, which includes this file.
- **Does it touch payroll calculation, approvals or the ledger?** The file's jobs are the HR digest, retention, recurring journals and journal reversals, and it only checks WHICH companies a job runs for. Recurring journals are a ledger job; they pass in every run above. Nothing in it calculates pay or approves a run.
- **Verdict:** flaky, cause **not proven**. The "already has a subscription" error is what two processes sharing the one test database would produce (both give a subscription to every company that lacks one); the first failing run was made while two test runs overlapped on this machine (see the session notes), which fits but I cannot prove it. Tests run one file at a time (`fileParallelism: false`), and CI runs one process, so it should not occur there.
- **Owner:** Claude (this engagement), reported to the founder. If it fails in CI even once, the next step is to make `twoCompanies` tolerate a company that already has a subscription (that is a test helper change, not a product change) and to log which process held the database.
- **Status:** fixed on 2026-12-10, in the test only. The product code was not changed.

### Resolution (2026-12-10)

- **Second occurrence:** in a full local run on 2026-12-10 (5,341 tests passed, 1 failed), "run for every company while the switch is OFF" timed out at 120 s. The test database then held 3,537 companies.
- **Cause, now proven.** The jobs start from the list of EVERY company in the database, and with the switch OFF a real HR digest runs for each of them. A full run leaves thousands of companies behind (every test file makes its own), so the work grows with the run. The 2026-12-09 check looked at one company with many employees; the cause is many companies. The other job tests in the file are cheap because they enforce HR or Accounting, which skips nearly every company.
- **Measured** (3,504 empty companies in the test database): the old test body took 124.8 s, over the 120 s limit; with 1,000 companies, 2,000 and 3,500 the digest alone took 50 s, 69 s and 83 s, and real companies with staff and items are slower than empty ones. The new body took 0.1 s and saw exactly the two companies the test made.
- **Fix:** the test now shows the jobs only the two companies it created (`onlyThese` in `tests/integration/entitlements-jobs.test.ts`), and compares the result without depending on the order the database returns companies in. What it tests is unchanged: with the switch OFF, a company that did not buy the module still gets the job. No timeout was raised and no test skipped. The file passes (10 of 10).
- **The "already has a subscription" failure of 2026-12-09** is still explained only by two runs sharing the one test database. Never run two vitest runs at once.
- **Left as it is, to watch:** the helper `twoCompanies` gives every company without a subscription one, about 60 ms each (about 67 s for 3,500 in the measurement). That is inside the limit but not by a wide margin if this file ever runs late in a very large run. If it fails there, make that loop cheaper; do not raise the limit.

### Second resolution (2026-12-11)

- **It did fail there.** In a full local run on 2026-12-11 (about 3,500 companies waiting) three tests of `entitlements-jobs.test.ts` each timed out at 120 s, in that helper. Measured: giving 1,500 companies a subscription one at a time took 169 s and 252 s in two runs; eight at a time with the real function only 73 s (the audit-log writes queue behind each other).
- **Fixed in the tests only (branch ki1-two-companies):** both files that need every company to have a subscription (`entitlements-jobs.test.ts` and `entitlements-switch.test.ts`) now use `giveEveryCompanyASubscription` (`tests/entitlements-fixture.ts`), which writes the same subscription, module and history rows in bulk: 10.5 s to 11.7 s for 1,500 companies, and all 18 tests of the two files pass with 3,500 companies waiting. `tests/integration/entitlements-fixture.test.ts` pins that the bulk rows equal what `ensureSubscription` writes. No timeout was raised and no test skipped.
- **Still unproven:** the cause of the 2026-12-09 "already has a subscription" failure. It remains the explanation above (two test runs sharing one database); never run two vitest runs at once against the same test database.
