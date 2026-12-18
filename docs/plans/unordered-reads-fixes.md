# Plan: stop database row order from deciding anything that matters (follow-up to the duplicate-finding fix)

**Status: BUILT on branch `unordered-reads-build` (2026-12-18), after the founder's go; no migration. See section 10 for what was built and what the checks found.** (Original status: plan only, nothing built.) Written 2026-12-18 against `main` at `76622dc`. The founder accepted all five recommended answers on 2026-12-18 (section 8). The build waits for a separate "go".

Requirement IDs: CLAUDE.md rules 1 (read before write, no second implementation), 2 (money exact), 3 (statutory settings are data), 4 (tests first for pay, approval and audit code, never weaken a test), 5 (maker and checker stay separate), 9 (scope), 14 (documentation), 15 (honesty); `docs/plans/payroll-precheck-duplicate-order.md` (the fix this follows).

## 1. What was found

After the duplicate-finding fix (#402), the founder asked for a search of every database read that has no order. The search (read-only, against `main`) found 1,259 `findMany` calls in `src/`; 586 have an `orderBy` and 673 do not. Most of the 673 do not matter (lookups by id, sums, counts, dropdowns). Three groups can matter, because the answer then depends on the order PostgreSQL happens to return rows in, which it does not promise and which changes when a record is edited:

**A. Rates that pick "the one that started latest" and break a tie by row order (pay).**
- `loadRateBook` in `src/server/services/rates.ts` (lines 52 and 60): the contract rate for a contract, grade and day, and a person's own pay rate for a day.
- `overridesFor` in `src/server/services/payroll.ts` (line 342): a person's salary override for a component.
- All three sort by start date, newest first, and take the first. Two rows with the same start date keep the order the database gave, so the choice is arbitrary.
- The normal way to enter a rate prevents this: adding a contract rate or a personal pay rate ends the open one the day before and refuses a start date on or before an open rate's start (`addContractRateRecord`, `applyPayRate`). **But** nothing in the database forbids it, so a double-submit, or a start date equal to a rate that is already closed, can still create a tie. A salary override has no such check at all.
- Not reproduced. The development database has no ties (0 of 14 contract rates, 0 of 38 personal pay rates, 0 override ties), which says little: it is a small synthetic set.

**B. Bulk approval of attendance silently stops at 5,000 days (`approveWaiting`, `src/server/services/attendance-approval.ts`, around line 232).** It reads at most 5,000 waiting days, in no order, approves those it may (never the approver's own days, never a closed month) and reports "approved N". It does not say that more days are still waiting. A company with 3,000 guards has about 90,000 attendance days a month.

**C. 19 other reads that take a limited number of rows in no order, so which rows are taken is arbitrary.**
- People pages (`src/server/services/problems.ts`, three reads, cap 5,000, already documented as "the first 5,000").
- The sales module (module is off by default): the follow-up and automation jobs (`sales/automation.ts` 500 deals a rule, `sales/health.ts` 2,000 accounts, `sales/cases.ts` two reads), the erasure review list (`sales/privacy.ts`, six reads), the reports (`sales/reports.ts`, five reads, 20,000 cases) and two reads in `sales/activities.ts`.
- Low risk. In the scheduled jobs the same first rows may be chosen every run so that later rows are never reached; that is my inference, not proven.

Also noted: the default paying bank is kept to one by the service only (`paying-banks.ts` ends the other defaults), not by the database, and two reads pick "the default" with no order (`payments.ts`, `payment-file.ts`). No company in the development database has two.

## 2. What exists today (read on 2026-12-18)

- `ContractRate`, `EmployeePayRate` and `EmployeeSalaryOverride` all have a `createdAt` and no unique key on their start date.
- The same "newest start wins" pattern exists for tax rates and rules, billing rules, billing-basis settings and minimum wage versions (`tax-engine.ts`, `billing-rules.ts`, `paid-days.ts`, `minimum-wage.ts`). For the statutory rule tables the maintenance code refuses overlapping versions (`overlappingVersion`, `assertFillFits`); I did **not** read the billing rule and billing-basis guards.
- The onboarding wage-floor warning (#397) picks a rate the same way but breaks a tie in favour of the **lower** agreed rate (`src/lib/bulk-onboarding/wage-floor.ts` line 99), so on a tie the warning could judge a different rate from the one payroll pays.
- Checked and already fine (no change): policy reviews, holiday recovery (oldest first), the bank payment file rows, the salary override pick otherwise (sorted by start date, one per component), letters, policies, acknowledgements, PFAs, statutory pack drafts, training budgets.

## 3. The fix (recommended)

**A. One tie-break rule for rates.**
1. One small pure function `latestStarting` next to `isEffective` in `src/lib/dates.ts`: sort by start date newest first, then by `createdAt` newest first, then by `id`. **The one entered last wins a tie.** Every place in group A calls it; no second copy of the rule (rule 1).
2. Rates: `rates.ts` (contract rate, personal rate) and `overridesFor` use it. The three reads that feed them are not reordered; the rule makes the answer independent of read order.
3. The onboarding wage-floor warning uses the same rule, so it judges the rate payroll pays. This needs `createdAt` added to the contract rates that warning loads.
4. No new entry check, no database unique key (a unique key would also forbid a same-day correction, which "last entered wins" allows). See question 1.

**B. Bulk approval finishes the job.** `approveWaiting` reads the waiting days in a stable order (date, then id) in batches of 5,000, and carries on from where the last batch ended until none are left. Per day the same rules apply as now: not the approver's own days, not a closed month, and the audit entry. The answer gains no new fields unless a safety limit stops it (then it says how many are left). The page text is unchanged otherwise.

**C. Order on the other reads.** Each of the 19 gets an explicit, stable order (oldest first, then id), so the same rows are taken every time. The sales jobs' "same rows every run" question is not solved here; it is listed as a finding for that module (it needs a design, and the module is off). The two default-paying-bank reads take the oldest default.

**D. A guard so it does not come back.** A unit test reads the source and fails when a `findMany` uses `take` without an `orderBy`, with a short, reasoned allow-list for deliberate cases. It runs in the existing CI; no CI setting changes.

No schema change, no migration, no new permission, no change to any figure **unless two rates really do tie in real data** (then the one entered last is used from the next calculation; existing locked runs are not touched).

## 4. Tests first (they must fail before the code changes)

- **Pure unit tests** for `latestStarting`: later start wins; on the same start the later `createdAt` wins; on the same start and time the higher `id` wins; the answer is the same whichever way round the rows arrive; none in force gives nothing.
- **Rate book (integration, own company):** two contract rates for one contract, grade and start date with different `createdAt`; `loadRateBook` returns the later-entered one whichever way round the database returns them (the same "move the row" trick as `tests/integration/duplicate-order.test.ts`, verified, and the test skips visibly if the order cannot be forced). The same for a personal pay rate.
- **Overrides:** two approved overrides for one component, same start, different `createdAt`: the later-entered one is used by `overridesFor`.
- **A pay figure end to end:** a worked tie ends in the kobo the later-entered rate gives (example below).
- **Onboarding warning:** a tie is judged on the later-entered rate (it used the lower one before).
- **Bulk approval:** with more waiting days than one batch (the batch size is a constant the test can lower), every eligible day is approved, the approver's own days and closed months are still skipped, counts add up, and a second call approves nothing. Existing `attendance-approval-screens` tests stay green, unchanged.
- **Guard test:** fails on today's `main` (it finds the 21 reads), passes once they are ordered; shown failing first.
- **Break-it runs:** remove the tie-break, then the batching, then one added `orderBy`; each must be caught by a named test.
- **Unchanged and must stay green:** the golden datasets, `rates-pay-rate-precedence`, `pay-rate-*` tests, `mid-month-pay-rate`, and the full suite.

## 5. Steps

1. Tests (all of section 4) written first, run, shown failing. One commit.
2. `latestStarting`, rate book, overrides, onboarding warning aligned. One commit.
3. Bulk approval in batches. One commit.
4. Order on the 19 other reads and the default paying bank. One commit.
5. Release note, explain-back note (rates and approval are critical modules), typecheck, eslint, the full suite. One commit.

## 6. What I did NOT do, and what I am unsure of

- Nothing is built. No tie has been reproduced, and I do not know whether any exists in real data (nothing is deployed).
- The statutory and billing versions (tax, pension, payroll, employer cost, billing rules, billing-basis settings, minimum wage) are the same pattern. I saw the overlap checks for the statutory ones and did not read the billing ones. They are **not** changed here (question 2).
- About 580 other unordered reads were not read individually (heuristics only); they are lookups and totals that do not depend on order as far as the script could tell.
- The sales jobs may keep choosing the same first rows (finding, not work).
- Batching the approval means one click can approve a very large number of days at once; the approver rules per day are unchanged, but it is a bigger action than before. I recommend a safety limit (40 batches, 200,000 days) with a plain message if it is reached.

## 7. Questions for the founder (recommended answers first)

1. **When two rates (a contract rate, a person's own rate or a salary override) start on the same day, which applies?**
   Recommended: **the one entered last** (a same-day correction works without deleting anything). Alternatives: refuse a same-day entry; the lower amount wins.
2. **The same "newest start wins" rule also picks tax, pension, payroll, billing and minimum wage versions. Include them?**
   Recommended: **no, leave them**: they are guarded by overlap checks, are statutory settings under rule 3, and a change there should be its own plan. They go on the findings list.
3. **Bulk approval of attendance: what should happen when there are more waiting days than one batch?**
   Recommended: **carry on in batches until all are done**, with the safety limit above. Alternative: approve one batch in a stable order and say how many days are still waiting.
4. **The 19 other reads and the default paying bank: order only?**
   Recommended: **yes, a stable order only** (oldest first); no change to sales job logic, which waits for a design.
5. **Add the guard test that fails on a new `findMany` with `take` and no `orderBy`?**
   Recommended: **yes**.

### Worked example for question 1

A guard grade on one contract has two rates that both start on 1 March 2027: 120,000.00 entered on 20 February, and 125,000.00 entered on 25 February (a correction). With the contract's 70% share, the person's pay base is 84,000.00 or 87,500.00. Today the database decides which. After the fix the rate entered last, 125,000.00, always applies: 87,500.00.

## 8. Founder's answers

2026-12-18: "Accept all five". Each answer is the recommendation put to the founder, accepted as written. The design in section 3 already follows them.

1. **Tie rule. ACCEPTED:** when two rates (a contract rate, a person's own rate or a salary override) start on the same day, **the one entered last applies** (then the higher id as the final tie-break). No new entry refusal and no database unique key.
2. **Statutory and billing versions. ACCEPTED:** left as they are (tax, pension, payroll, employer cost, billing rules, billing-basis settings, minimum wage). They stay on the findings list for their own plan.
3. **Bulk attendance approval. ACCEPTED:** carries on in batches of 5,000 in a stable order until none are left, with a safety limit of 40 batches (200,000 days) and a plain message if it is reached. The approver's own days and closed months are still skipped per day.
4. **The other 19 reads and the default paying bank. ACCEPTED:** a stable order only (oldest first, then id); the default paying bank takes the oldest default. No change to the sales job logic.
5. **Guard test. ACCEPTED: yes.** A unit test fails on a `findMany` with `take` and no `orderBy`, with a short reasoned allow-list. No CI setting changes.

The build still waits for a separate "go".

## 9. Findings for the list

- The sales scheduled jobs (automation, health scores, case clocks) may take the same capped first rows every run; they need a design that leaves processed rows out of the next read.
- The statutory and billing version tables use the same pattern as the rates; a later plan could give them the same tie-break and the same guard.
- A database unique key on (contract, grade, start date) and (person, start date) was considered and not recommended (it would block same-day corrections and needs a data check and a migration).
- Other unordered reads that were not individually read (about 580).

## 10. Built (2026-12-18, branch `unordered-reads-build`)

Built after the founder's "go" (answer "Yes, build all four parts", 2026-12-18). No migration, no permission, no setting.

- **A. One tie rule.** `compareLatestStarting` and `latestStarting` in `src/lib/dates.ts` (later start, then entered last, then higher id). Used by `loadRateBook` (contract rate, personal pay rate; `rates.ts`), `overridesFor` (`payroll.ts`, now exported so it can be tested) and the onboarding wage-floor warning (`wage-floor.ts` sorts on the rate's id and entry time; `onboarding-wage-floor.ts` loads them).
- **B. Bulk approval in batches.** `approveWaiting` (`attendance-approval.ts`) reads in a fixed order (date, then id), 5,000 at a time, each batch starting strictly after the last day of the one before, up to 40 batches. The batch size and the limit can be passed in so a test can use a handful of days. The answer has a `notReached` count only when the limit stopped it; the action's message says so.
- **C. Order on the other reads.** 20 reads (not 19: the plan's bullets add up to 20, its heading said 19) now have `orderBy` (`createdAt` then `id`; `id` alone for the two models that have no `createdAt`: the reconciliation finding and the handover event). The two default-paying-bank reads take the oldest default.
- **D. The guard.** `tests/unit/limited-reads-have-an-order.test.ts` reads `src` and fails on a `findMany` with its own top-level `take` and no `orderBy`. It first listed 25 reads; five were false alarms (a `take: 1` inside a nested `select`, meaning "is there any"), so it now looks only at the call's own top-level keys. The allow-list is empty.

**Things the build found that the plan did not say.**
1. Prisma's `cursor` cannot be used for the batches: an approved day no longer matches the "waiting" filter, so the cursor row is not found and the read skips ahead (seen in the first run: 6 of 8 days approved). The batches use a plain "after this (date, id)" condition instead.
2. Ordering a capped read means the database sorts all matching rows before taking the first N, where before it could stop early. The caps are 500 to 20,000 rows, so this is small, but it is a cost; not measured.
3. Two defaults for one company's paying bank were not reproduced in real data; the test inserts them directly.

**Checks.** New tests: `latest-starting`, `rate-ties`, `override-ties`, `wage-floor-ties` (unit); `attendance-approval-batches`, `default-paying-bank-order`, `rate-tie-pay-figure` (integration, a pay figure end to end: 360,000.00, not 300,000.00); `limited-reads-have-an-order` (guard). Break-it runs, each caught by a named test and the file restored byte-identical: entry-time tie-break removed (8 failed), wage-floor sort (2), rate book (2, and the pay figure test: 60,000.00 out), overrides (1), batching removed (4), batches restarting from the top (1), one added `orderBy` removed (guard, 1), default bank order removed (1). The first version of the tie fixtures let an id fallback pass by chance; the ids were changed so the later-entered row has the lower id.
