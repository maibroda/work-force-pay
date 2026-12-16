# Journey 2, step "Validate employees": a read-only people check before calculating (plan, 2026-12-15)

**Status: BUILT on branch people-check (no migration), 2026-12-15; see "Built" at the end.** Payroll is a critical module, so this waits for the founder's "go" (CLAUDE.md). Source: the scorecard (`docs/plans/five-journeys-scorecard.md`, journey 2, step "Validate employees" = PARTIAL) and the founder's go-ahead "go with your recommendations" (2026-12-15).

## What I found (read from `src/server/services/payroll.ts`)
- There is no "validate" step before calculating. `runPayroll` assembles the people, calculates, and writes everything and the findings in one database transaction (`validate()` at line 1003 runs inside that flow, using the calculated figures). There is no dry-run path.
- You can already calculate again as often as you like while the period is open, and the run page lists the findings by category with filters ("Validation categories"). So a dry-run copy of the pay engine would add little and would be a second copy of pay logic to keep in step. **I recommend against it.**
- What is missing is the step **before** the first calculation: "are my people's records ready?" Today a missing bank account, a duplicate account, a person with no deployment or no pay, work recorded after an exit date, or overtime and arrears waiting for approval only show up after you press Calculate.
- Many of the checks in `validate()` need no figures at all (they read the person's record or a queue): bank missing or not a 10-digit account, bank details changed recently, suspected duplicates (`findDuplicates` and `recentBankChanges` are already separate helpers), no current deployment and no personal pay rate, work after the exit date, a suspended person with work days, overtime or arrears or deductions awaiting approval (not included in the run), and wrong-client or wrong-location work register entries. The rest need calculated figures (no agreed rate for the days worked, tax or pension details when tax or pension is due, negative net pay, deduction limits, variance against last month) and stay where they are, after calculating.

## Proposed (no migration)
A **People check** for a payroll period, on the Payroll periods page and as a first row on the run page before the first calculation: "Before you calculate: N people checked, X need attention", each listed with the person, what is wrong, and a link to the page that fixes it (Employees, bank change request, Operations, Deployments, and so on). Read-only: it writes nothing and changes no figure.
- It runs the **same checks with the same codes and wording** as the run's findings, so what it shows is what the run would flag. To keep one copy of each rule, the figure-free checks are lifted out of `validate()` into small pure functions that `validate()` itself then calls (for example the bank check, now three lines inside the loop). Behaviour of a run does not change; the golden dataset and all payroll tests must still pass unchanged.
- It covers the people who would be in the period (the same assembly the run uses), not exited people paid in earlier periods.
- Permission: `payroll.view` to see it (same as the periods page); it needs no run permission because it changes nothing.
- It is advice, not a gate: it does not block Calculate (the run's own critical findings still block approval, as today). A "block calculating until clean" option is a decision for you, not assumed.

## Tests first (before any code)
1. **Same findings as the run (the key test).** Build a company with deliberately faulty people (no bank, short account number, duplicate account, no deployment and no pay rate, work after exit, bank changed last week). Run the People check, then `runPayroll`. Every People check finding for a paid person must appear in the run's findings with the same code, severity and employee; and for the figure-free codes the two sets are equal.
2. **Nothing written.** Row counts of runs, records, issues, audit log and queues are unchanged after the check; running it twice gives the same answer.
3. **Company isolation and permission.** Another company's people never appear; a role without `payroll.view` is refused.
4. **A clean company shows "ready"** and an empty list.
5. **Refactor safety.** The existing payroll integration tests and the golden dataset pass unchanged after the checks are lifted out; mutation checks on each lifted check (a mutant that skips it fails both the People check test and the run test).

## Risks
- Lifting checks out of `validate()` touches the pay-critical file, though not any figure. Mitigated by the equivalence test and the unchanged golden tests. If you prefer zero change to `payroll.ts`, the fallback is to write the checks separately in the new service and keep them equal by the equivalence test only (a second copy of each rule).
- The People check can be clean while the run still finds figure-dependent issues (no rate for the days worked, negative net). The page says so in words.

## Decisions for the founder
1. **Go** for this design (read-only People check, shared checks lifted out of `validate()`), or the fallback (separate copy), or something else?
2. **Advice or gate?** Show only (recommended), or also refuse to calculate while a person has no bank account?
3. **What else belongs in "validate"?** My list is above. Anything you check by hand before a payroll that is not on it (for example a probation end date, a pending pay rate approval, a contract that ended)?

## Built (2026-12-15)
As planned, with these differences. The shared checks are in `src/lib/payroll/people-check.ts` (bank, no deployment, work after exit, the three queue notices, recently changed bank, duplicates, and the rule for who is in a pay month); `validate()` and the population query in `payroll.ts` call them. The read-only service is `src/server/services/payroll-precheck.ts`; the card is `src/app/(app)/payroll/people-check-card.tsx`, shown on Payroll periods and Payroll runs for the earliest OPEN period (no new page, so no navigation or entitlement registration). Rule-book readiness already has its own Payroll setup card, so this card covers people records only (the service also returns the rule-book states). Advice, not a gate. Verified: 2 integration tests (the key equivalence test, isolation and permission); 6 of 6 mutations caught; 70 payroll test files and golden unchanged (740 tests); typecheck and eslint clean. Not done: a browser check of the card; probation, pending pay-rate approvals and ended contracts are not in the list yet.
