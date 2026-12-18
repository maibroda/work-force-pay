# Plan: two versions that start on the same day, in the statutory, billing and pay-setting tables (follow-up to the ordering fixes, PR #405)

**Status: plan only. Nothing is built, and the first part needs no migration. Not yet committed.** Written 2026-12-18 against `main` at `46b0475`. The founder accepted all five recommended answers on 2026-12-18 (section 8). The build waits for a separate "go", and the optional database guard (part 2) is a migration and waits for its own "go".

Requirement IDs: CLAUDE.md rules 1 (read before write, no second implementation), 2 (money exact), 3 (statutory settings are data, versioned), 4 (tests first for pay, statutory and approval code, never weaken a test), 5 (tenant isolation, maker and checker), 7 (migrations reversible), 9 (scope), 14 (documentation), 15 (honesty). It follows `docs/plans/unordered-reads-fixes.md`, where the founder decided (answer 2) that the statutory and billing version tables were "left out and kept for their own plan". This is that plan.

## 1. What was found (read-only, 2026-12-18)

The earlier audit said these tables "use the same 'newest start wins' pattern". That is true of the reads, but reading the writes shows the risk is **smaller than the rates I fixed in #405**: the application already refuses a same-day or overlapping start when a version is entered, for every one of these tables.

| Table (what it holds) | Entry refuses a same-day or overlapping start? | Where |
|---|---|---|
| PAYE rule (`TaxRule`) | Yes: "an open tax rule already starts on or after this date", and `overlappingVersion` against closed ones | `statutory.ts:315-330` |
| Pension rule, employer-contribution rule | Yes, same two checks (when the bureau publishes to a client) | `rule-library.ts:264-304` |
| Payroll rule (`PayrollRule`) | Yes: "an open payroll rule already starts on or after this date"; a bounded filler must fit a real gap (`assertFillFits`) | `statutory.ts:498-516` |
| Minimum wage rule | Yes, same two checks, at the bureau and at each client | `rule-library.ts:209-212, 278-281` |
| Billing rule | Yes, at proposal (`ruleProblems`) and again at approval ("starts on or after this date", "runs past the day this one starts") | `lib/billing-rules.ts:96-98`, `server/services/billing-rules.ts:196-198` |
| VAT and withholding rates (`TaxRate`) | Yes, at proposal (`rateProblems`) and at approval | `tax-engine.ts:52-53, 153` |
| Hourly rate, contract paid-days basis, how a person is paid (`HourlyRate`, `ContractPayBasis`, `EmployeeCompensationType`) | Yes, at approval: "already starts on or after this date" | `hourly-pay.ts:149-152, 268-271`, `pay-basis.ts:66-70` |
| Software price book, metric targets | Not applicable: the database has a unique key on (currency, start) and (organisation, metric, start) | `schema.prisma` |

**What is not protected.**
- The database itself. No unique key or exclusion rule stops two overlapping versions; only the application's checks do. A migration, a seed script or a direct edit can put them in.
- Two people entering at the same moment. Entry runs in an ordinary transaction (the only strict one in the code is the ledger check), so two simultaneous entries can each pass the check and both be saved.
- The reads. When such a row does exist, nothing decides between two versions in force on the same day except the order the database happens to return. The dev database has none today (0 same-day pairs and 0 overlapping pairs in every table above), but it holds only four versions per rule kind, so that proves little.

**The reads that choose "the version in force on a day"** (all select the latest start, none breaks a tie):
- Pure functions that choose by latest start and break no tie: `rateOn` (`lib/tax-engine.ts:24`), `ruleOn` (`lib/billing-rules.ts:45`), `ruleInForceOn` (`lib/minimum-wage.ts:140`), `resolveSetting` (`lib/paid-days.ts:58`) and `compensationTypeOn` (`lib/payroll/hourly-rates.ts:71`). The last one keeps the first row it meets on a tie, so its answer follows the order the caller passed.
- **One already does the safe thing:** `resolveHourlyRate` (`lib/payroll/hourly-rates.ts:44`) refuses two approved hourly rates in force on the same day at the same level ("refused, not guessed") and stops with a plain message. That is a precedent in this code base for question 1 below, and it needs no change.
- Database reads with `orderBy effectiveFrom desc` and `findFirst`: the PAYE, pension, payroll rule and employer-cost reads the pay run uses (`statutory.ts:29, 158, 177, 214`); the same three checked by the verification gate (`statutory-verification.ts:47-49`); the minimum wage rule (`minimum-wage-rules.ts:40`); the policy value check (`policy-values.ts:67`), the policy register (`policy-register.ts:103`) and the onboarding proration read (`onboarding-batch.ts:74`).
- **Two selections are made in two places for the same rule**: the pay run (`statutory.ts`) and the verification gate (`statutory-verification.ts`) each run their own `findFirst`. With two overlapping versions they could pick different rows, so the gate could verify one version and the pay run use the other. This is the same shape as the duplicate finding fixed in #402.

**A gap in my own earlier fix (#405).** Two more reads of a person's personal pay rate choose by start date only, and were not changed: `loans.ts:41` (the pay used for a loan) and `settlements.ts:71` (the **final settlement**, "personal pay rate in force at the last working date"). Entry refuses a same-day personal pay rate (it closes the open one and refuses a start on or before it), so the same-day case is as unlikely as above, but these are reads of the same rate I made deterministic in the pay run, and they should agree with it.

**Checked and fine:** `policies.ts:53` only returns a date, which is the same whichever of two rows is picked; the other reads of the pay-rate tables (`hr-overview.ts:140`, `payroll-precheck.ts:54`) list rows or test that one exists and do not choose between them; listings that only display (`orderBy effectiveFrom desc` in `statutory.ts` lists, `rule-library.ts:395-398`) do not need a tie-break.

## 2. What exists today to reuse (rule 1)

- `latestStarting` and `compareNewestStart` in `src/lib/dates.ts` (merged in #405): newest start, then entered last, then higher id. They work on rows with a Date start and optional `createdAt` and `id`.
- Every table above has `createdAt`.
- `overlappingVersion` and `rangesOverlap` in `src/lib/paye-dates.ts`: the existing overlap test, reusable for any check or report.
- The "take with no order" guard test (`tests/unit/unordered-take-guard.test.ts`) is the pattern for a second guard.

## 3. The fix (recommended)

**Part 1: make the reads agree (no migration).**
1. The five pure selectors above (not `resolveHourlyRate`, which already refuses) use `latestStarting`, so the answer never depends on the order they are handed. Loaders pass `createdAt` and `id` through (they already read whole rows in most places; the build checks each).
2. Every database read that chooses a version with `findFirst … orderBy effectiveFrom desc` gets the two extra keys, `createdAt desc` then `id desc`, exactly the rule from #405 (the one entered last wins). The pay run and the verification gate use the **same** ordering, so they cannot pick different rows. The two personal pay rate reads (`loans.ts`, `settlements.ts`) get it too.
3. A guard test fails when a `findFirst` that orders by `effectiveFrom` or `effectiveDate` has no further key, with a short reasoned allow-list (the price book, which has a unique key).

Nothing changes in what any screen shows or in any figure unless two versions already overlap, which cannot be entered through the application.

**Part 2 (optional, separate plan and separate "go"): a database guard.** A PostgreSQL exclusion rule per table (a date range per organisation, or per scope, that may not overlap) is the only thing that also closes the two-people-at-once case and rows put in from outside the application. It needs a migration with a reversible `down.sql`, the `btree_gist` extension on the database (not yet known to be allowed on the planned Lagos host), a check that every existing row satisfies it, and care for tests that deliberately create overlaps. I recommend deciding it after part 1, not now.

## 4. Tests first (they must fail before the code changes)

New tests, each shown failing against today's code. Overlapping rows cannot be made through the services (they refuse), so tests insert them directly, as the #405 tests did, and force the wrong database order by changing an indexed column away and back.
- Pure: for each of `rateOn`, `ruleOn`, `ruleInForceOn`, `resolveSetting`, `compensationTypeOn`: two rows with the same start, handed in both orders, always give the one entered last; a later start still beats an earlier one entered later; no rows gives nothing.
- Database: PAYE, pension, employer-cost and payroll rule with two overlapping versions, rows written in both orders: the pay run's read and the verification gate's read return the **same** version (the test that would have caught the two-place problem).
- `loans.ts` and `settlements.ts`: two same-day personal pay rates give the one entered last.
- Guard test (section 3.3), shown failing on today's `main`.
- Existing tests stay unchanged and green, including the golden datasets, `statutory-*`, `billing-rules-*`, `tax-engine-*`, `hourly-*`, `pay-basis-*` and the verification gate tests.

## 5. Steps (small commits, one branch `version-tables-ties`)

1. Tests first (all of section 4), shown red.
2. The pure selectors use `latestStarting`; loaders pass `createdAt` and `id`.
3. The database reads get the two extra keys (statutory, verification, minimum wage, policy, onboarding proration, loans, settlements), the pay run and the gate sharing one ordering.
4. The guard test, release note and an explain-back note. Typecheck, eslint, break-it runs (remove the tie-break; remove one extra key), then the full suite.

## 6. What I did NOT do, and what I am unsure of

- Nothing is built. No migration. No production data touched; the dev database was only read.
- I did not read the roughly 580 other unordered reads one by one (carried over from the earlier audit).
- **Worked example (invented numbers to illustrate the rule, not a rate):** two pension versions both start 1 January 2027 on one company, because a row was put in outside the application: employee rate 8% entered 2 December and 9% entered 10 December. On pensionable pay of 200,000.00 the contribution is 16,000.00 or 18,000.00. Today either could be used, and the pay run and the verification gate could use different ones. After the fix both always use the 9% version, the one entered last.
- I assumed "the one entered last" is also the right answer for statutory versions. That is your decision (question 1): a wrong silent pick on a tax rule is worse than on a wage rate.
- I could not check whether the planned host allows `btree_gist`, so part 2 may not be possible there.

## 7. Questions for the founder (recommended answers first)

1. **Which version should apply if two statutory or billing versions are ever in force on the same day?**
   a. (Recommended) The one entered last, the same rule you chose for rates, everywhere, with the pay run and the verification gate using the same pick. One rule to explain, and no new way for payroll to stop.
   b. Stop the pay run (and the gate) with a plain message naming the two versions, as hourly rates already do (`resolveHourlyRate`). Safer against a silent wrong tax, but I found no way in the application to remove or correct a statutory version once entered, other than adding a newer one (I did not search every screen), so the user could be stuck until someone fixes the data.
2. **Include the two personal pay rate reads that #405 missed (the loan pay and the final settlement)?** (Recommended: yes, as part of this build.)
3. **Add the guard test that fails on a `findFirst` ordered only by start date?** (Recommended: yes.)
4. **The database guard (part 2): plan it now, later, or not at all?** (Recommended: later, after part 1, and only after checking the host supports it.)
5. **Anything else to include?** (Recommended: no. Findings go on the list.)

## 8. Founder's answers

The founder accepted all five recommended answers on 2026-12-18 ("Accept all five"):
1. Two statutory or billing versions in force on the same day: **the one entered last applies**, everywhere, with the pay run and the verification gate using the same pick. No new way for payroll to stop.
2. The two personal pay rate reads that #405 missed (`loans.ts`, `settlements.ts`) are **included** in this build.
3. The **guard test** on a `findFirst` ordered only by start date is **added**.
4. The **database guard (part 2)** is planned **later**, after part 1, and only after checking that the host supports it. It is not part of this build and needs its own plan and "go".
5. **Nothing else** is included; findings go on the list.

The build waits for a separate "go".

## 9. Findings for the list (not to build)

- The default salary structure read (`rates.ts:39`) is unordered and its default is not enforced by the database (carried over).
- Two people entering a version at the same moment can both pass the application's checks (default transaction level); only part 2 closes it.
- I found no way to end-date or correct a statutory version once entered, other than adding a newer one (not every screen was checked); if that is right, question 1b could leave a user stuck.
