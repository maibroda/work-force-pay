# Plan: entitledOrgs() reads the subscriptions in bulk instead of one company at a time

Status: PLAN ONLY (nothing built). Needs the founder's "go" before any code changes, because `entitledOrgs` decides which companies a scheduled job runs for, which is access control.
Written 2026-12-12. Touches no migration, no new dependency, no screen, no pay figure.

## 1. The task in plain words

The scheduled jobs (nightly retention, the HR digest, payroll reminders, journal reversals, recurring journals, analytics alerts and the sales jobs) run for every company. Before each runs for a company, it asks `entitledOrgs(companyIds, job)`: "may this job run for this company, given what the company bought?" (`src/server/services/entitlement-switch.ts`).

When the job's module is switched to REPORT or ENFORCE, that function looks up each company's subscription one company at a time: two database reads per company (the subscription, then its modules), so 2N + 1 reads for N companies. The aim is to answer for all companies in a fixed, small number of reads, and to give exactly the same answers.

## 2. What exists today (verified in the code)

- `entitledOrgs` (lines 86 to 98): works out the job's module; if it is `core` or `bureau`, returns every company; reads that module's switch row (one read); if the row is missing or OFF, returns every company. Only otherwise does it loop over the companies, calling `modulesOn(id)` for each, then the pure rule `decide(...)` from `src/lib/entitlements/guard.ts`.
- `modulesOn(orgId, at = now)` (`src/server/services/subscriptions.ts:168`): reads the company's subscription; none means it returns `null`; otherwise reads that subscription's module rows that are active at `at` (`startsOn <= at` and (`endsOn` empty or `endsOn > at`)), drops unknown keys, de-duplicates, orders by catalogue.
- `decide(...)`: `null` modules count as the core only (so in ENFORCE a company with no subscription is refused, in REPORT it is allowed but logged).
- In REPORT mode each company that would be refused gets one log line, `entitlement_would_refuse` (module, kind "job", entry, organization id).
- `orgEntitled(orgId, job)` is `entitledOrgs([orgId], job)`: one company, so it is already cheap.
- Eleven calls to `entitledOrgs` and one to `orgEntitled`, in ten services (analytics-alerts, journals, payroll-reminders, recurring-journals, reminders (HR digest), retention, sales/activities, sales/automation, sales/cases (two), sales/health). The eleven pass a list of company ids and use the result as a set; the `orgEntitled` one passes a single company.

## 3. How big the problem is (stated honestly)

- **Today it costs nothing.** Every module switch is OFF, so `entitledOrgs` returns after one read. The slow loop only runs once the platform administrator turns a module to REPORT or ENFORCE. This is preparation, not a live fault.
- **The count.** With a module on: 2N + 1 reads. For 3,500 companies that is 7,001 reads, each a separate round trip to the database, in a job that runs nightly.
- **Not yet measured.** I have not timed this path. Step 1 below measures it before any change, so the claim "it is slow" is a number and not a guess.
- **A test already pays for the same pattern.** The entitlements tests needed a bulk helper in #348 because per-company work over thousands of leftover companies is slow; that was the write side. This is the read side.

## 4. Proposed change (small, one file for the logic)

1. New function `modulesOnMany(orgIds, at)` in `subscriptions.ts`, beside `modulesOn`. It returns a map from company id to its modules (or `null` when it has no subscription), using the same rules as `modulesOn` line for line:
   - read the subscriptions of all the companies (`organizationId in (...)`), in chunks of 5,000 ids (the same chunk size as the retention work, well under the database's parameter limit);
   - read the active module rows of all those subscriptions (`subscriptionId in (...)` with the same `startsOn` / `endsOn` condition);
   - group, drop unknown keys, de-duplicate and order by catalogue, exactly as `modulesOn` does.
   `modulesOn` itself is left as it is (the per-request guard still uses it for one company).
2. `entitledOrgs` keeps its first lines unchanged (core and bureau, the switch row, OFF returns everyone). Only the loop changes: one call to `modulesOnMany` for all the ids, then the same `decide(...)` and the same log line, per company, in memory.
3. Reads go from 2N + 1 to 1 + 2 per 5,000 companies (3 reads for 3,500 companies).

## 5. What must stay exactly the same

- The returned list: same companies, same order as the input, and a company id given twice is returned twice (as today).
- A company with no subscription: null modules, refused in ENFORCE, allowed with a log line in REPORT.
- A module row that has ended, or has not started yet, does not count; an unknown module key in the data is ignored.
- One `entitlement_would_refuse` log line per company that would be refused, with the same fields.
- An unknown job name still throws (the function's own comment says so; that check is in `effectiveModule`, which I did not read in full and will not change).
- The result of the whole run must not depend on how long it takes: today `at` is read once per company and so differs by milliseconds between companies; the new code reads the time once for the whole list. A module that starts or ends in the same few milliseconds as the run could therefore be seen the same way for all companies instead of differently for neighbours. This is the only behavioural difference, and it makes the answer more consistent, not less.

## 6. Tests first (they must fail before and pass after where the behaviour is new)

1. **Equivalence test** (new, integration): build companies covering every case (no subscription; a current module; a module that ended; a module that starts tomorrow; two active rows for one module; an unknown module key; the module not bought), run the old per-company routine (kept inside the test as the reference answer) and the new `entitledOrgs` in OFF, REPORT and ENFORCE, and require the same list, the same order, the same duplicates and the same log lines.
2. **Number-of-reads test**: with 50 companies, the subscription and module tables are read a fixed small number of times, not per company. Fails on today's code (2 reads per company, so 100 reads of those two tables), passes on the new code (2 reads in all).
3. **Chunking test**: more than one chunk of ids returns the same as one chunk (run with a small chunk size set from the test).
4. The existing tests stay untouched and must pass: `entitlements-jobs`, `entitlements-switch`, `entitlements-subscriptions`, and the job tests that call `entitledOrgs` through the services.

## 7. Steps (each ends with a check; none starts without your "go")

1. Measure today's path on a private database with 3,500 companies: reads and time, in REPORT and ENFORCE. Report the numbers before changing anything.
2. Write the three new tests; confirm 1 and 2 fail on the current code for the right reason.
3. Add `modulesOnMany` and change the loop in `entitledOrgs`.
4. Run the new tests, the entitlements suites, typecheck and lint; measure again on the same database.
5. Release note and an explain-back note (below), one PR, CI, your "merge".

## 8. Risks and what I will not do

- **Critical module.** This is access control for scheduled jobs: a wrong answer would let a job run for a company that did not buy the module (in ENFORCE) or stop it running for one that did. The equivalence test against the old routine is the main protection; I will not merge on a partial result.
- **Not changed:** `loadEntitlements`, which reads two things per web request for one company when any switch is on (cheap for one company, a separate question, left alone); `modulesOn` itself; the switch rules; `setMode`; any screen; any migration. No new dependency.
- **Not tested here:** behaviour against a very large production database. The measurement is on a private test database.

## 9. Questions for the founder

1. Do you approve building this as described (reads in bulk, same answers, one new function)?
2. Is it acceptable that the time is read once for the whole list (section 5, last point)? I think so, because it removes a millisecond-level inconsistency, but it is a visible difference in the code.

## 10. Explain-back note (to be completed after the build)

What it will say, in payroll words: before a nightly job runs for a company, the system checks whether that company bought the module. Today it checks the companies one by one, like phoning each client separately; the change checks them all with one call and applies the same rule. Worked example: 3,500 companies, module in ENFORCE, 3,000 of them bought it; both the old and the new routine return the same 3,000, in the same order; the old one made 7,001 database reads and the new one makes 3. The proof will be the equivalence test.
