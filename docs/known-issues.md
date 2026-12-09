# Known issues

One entry per issue that is understood well enough to live with, with an owner and what would close it. Newest first.

## KI-1: `entitlements-jobs.test.ts` failed 3 tests in one local full run (2026-12-09)

- **What happened:** in one local full-suite run, three tests of `tests/integration/entitlements-jobs.test.ts` failed: two with "Test timed out in 120000ms" (the two that call `runDigestForAllOrgs` and `generateDueForAllOrgs`) and one with "This company already has a subscription" from the file's `twoCompanies` helper.
- **What I did (2026-12-09), no timeout raised and no test skipped:**
  - The file alone, three times: 10 of 10 pass each time, slowest test 5.0 s (limit 120 s).
  - The file after the 1,000-employee payroll scale test in the same run, so the jobs see a large company: 13 of 13 pass, slowest 2.8 s. So it is **not a slowdown that grows with data**.
  - Unit suite plus the entitlement integration files: 196 files, 2,459 tests pass.
  - CI's `verify` (the full suite on a clean machine) passes on PR 322's head commit, which includes this file.
- **Does it touch payroll calculation, approvals or the ledger?** The file's jobs are the HR digest, retention, recurring journals and journal reversals, and it only checks WHICH companies a job runs for. Recurring journals are a ledger job; they pass in every run above. Nothing in it calculates pay or approves a run.
- **Verdict:** flaky, cause **not proven**. The "already has a subscription" error is what two processes sharing the one test database would produce (both give a subscription to every company that lacks one); the first failing run was made while two test runs overlapped on this machine (see the session notes), which fits but I cannot prove it. Tests run one file at a time (`fileParallelism: false`), and CI runs one process, so it should not occur there.
- **Owner:** Claude (this engagement), reported to the founder. If it fails in CI even once, the next step is to make `twoCompanies` tolerate a company that already has a subscription (that is a test helper change, not a product change) and to log which process held the database.
- **Status:** open, watching. Not a reason to hold S2's migration: the migration is additive and was applied only to the test database.
