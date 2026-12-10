# Explain-back note: one place for "which payroll runs count" (step 0 of the payroll-governance plan)

No migration, no change to any pay rule, no change to what any screen or report shows today.

1. A payroll run moves through DRAFT, CALCULATED, PENDING_APPROVAL, APPROVED, LOCKED, PAID. A run that was replaced is SUPERSEDED and is outside that order.
2. Many screens and reports do not ask "is it exactly LOCKED?" They ask "has it got at least as far as LOCKED?": the ledger posting, billing, the bank payment file, remittances, profitability, revenue split, the period close. Others ask "at least APPROVED?": payslips, the employee portal, cost reports.
3. Until now each of about twenty-five places answered by typing the list out ("LOCKED or PAID"). That is fine today and fatal the day we add Reconciled and Archived: they come after Locked, nobody would remember to add them to twenty-five lists, and those runs would quietly vanish from payslips, the ledger and the bank file, with no error.
4. Now `src/lib/run-status.ts` holds the order once. "At least LOCKED" means "LOCKED and everything after it in the order". Adding Reconciled means putting it in its place in that one list; every report follows.
5. Today's answers are unchanged. The helper gives exactly the old lists (a test pins each one): at least CALCULATED is five statuses, at least APPROVED is three, at least LOCKED is two, before LOCKED is four.
6. Three safety nets. (a) A test lists every status the database knows and fails if one is not placed in the order or deliberately left outside it; the code also stops compiling in that case. (b) A test reads the source and fails if anyone types a run-status list by hand again; pay-period lists, which have a CLOSED status and are not changing, are exempted by name with the reason written down. (c) A test shows that when Reviewed, Reconciled and Archived are added, Reconciled and Archived land in "posted", "approved or later" and "calculated or later", while Reviewed lands only before approval.
7. The guard found one place my search had missed on its first run: the portal's client-approval message tested "locked or paid" by hand. It uses the helper now.

**Worked example.** In March a run is LOCKED, posted to the ledger, and has a bank file. Under the old lists, "post to the ledger" asked "is it LOCKED or PAID?" Yes. After step 1 adds Reconciled, the run reaches RECONCILED once the bank statement is tied out. With a hand-typed list the question would now be "is it LOCKED or PAID?" No, so the March payroll would drop out of the ledger check, the profitability report and the period close. With the helper the question is "is it at least LOCKED?" and RECONCILED comes after LOCKED in the order, so March stays in every report. Nothing in the app needed to be edited.

**What could go wrong.** The order itself is the single point of truth: if a status were placed in the wrong spot, every report would follow the mistake. That is why placement is tested and the order is one short list that you can read. Single-status checks ("only a CALCULATED run can be recalculated", "a batch is created from a LOCKED run") were deliberately left as they are: they mean exactly that one state.

**Proved by:** `tests/unit/run-status.test.ts` (12 tests).

## Report
- **Task:** step 0 of `docs/plans/payroll-governance-plan.md` (no migration).
- **Changed:** new `src/lib/run-status.ts`; 22 files now call it instead of typing lists (finance proforma, remittance page, run page, payslip page, portal pages, accounting, billing, hr-metrics, ledger-integrity, payment-file, payments, payroll-calendar, payroll-controls, payroll, payslips, period-close, portal, profitability-trend, revenue-split, subscription-blockers, hourly-reports); release notes; the plan (two sentences about "frozen" lists corrected).
- **Not done (findings for later):** `payroll-calendar.ts` marks "pay date reached" when a run's status is PAID, and the last payment batch being marked paid does set a run to PAID (the first version of this note wrongly said nothing does; corrected in step 2, which also made the calendar read the payment state, so a payroll that is Reconciled still counts as paid); the report-level "a run at every status appears in every report" integration test waits for step 1, because until new statuses exist it can only test today's six; single-status checks listed above are unchanged on purpose.
- **Security and data impact:** none; no data, no permissions, no tenant scoping changed.
