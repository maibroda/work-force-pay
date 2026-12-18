# Plan: an expiry date on a personal gross brought in by the employee CSV import

**Status: BUILT on branch csv-expiry-build (2026-12-18, not merged; the plan was merged as #409). The four questions were ANSWERED 2026-12-18 (all four recommendations accepted, section 6). No migration was needed; the founder gave the go on 2026-12-18 (pay is a critical module).** Written 2026-12-18. The founder accepted my recommendation on 2026-12-18 that the mandatory expiry on personal-gross adjustments also applies to the employee CSV import (it already applies to the onboarding workbook, source `ONBOARDING_OVERRIDE`, decision 8 of 2026-12-13). Reading the code for this plan turned up one thing the founder should look at before the build starts (section 3): the CSV import is also where **office staff salaries** come in, and a literal "every personal gross expires" would end those salaries on a date. Section 6 lists the questions.

Requirement IDs: CLAUDE.md rules 4 (tests first), 5 (security), 6 (synthetic data), 9 (scope), 14 (documentation), 15 (honesty). Critical module: pay (a pay rate decides what a person is paid). Needs the founder's "go" before any code.

## 1. What it does, in plain words

Today a row of the employee CSV with a **Monthly Gross** becomes a **pay rate proposal** (source `IMPORT`) that a payroll manager approves. The proposal has no end date, so once approved the person is paid that gross **until someone replaces it**. The rule being added: a proposal made by the CSV import **must carry an end date** (the last day it applies), like an adjustment from the onboarding workbook. After that day the pay run stops using it. It never rolls over by itself.

## 2. What exists today (read on 2026-12-18, not assumed)

- **The import** (`src/lib/employee-import.ts`): the columns are `IMPORT_COLUMNS`; `Monthly Gross` and `Salary Structure` are optional. A gross that cannot be used (not a monthly naira amount, unknown structure) is a **warning**: the person is still saved, **without** a pay rate (lines 426 to 436). A usable one becomes `payRate` and reaches `createEmployeeInTx` as `monthlyGross` and `salaryStructure` (line 493).
- **Recording** (`src/server/services/employees.ts`, lines 167 to 173): `createEmployeeInTx` calls `recordProposal(..., "IMPORT")` when the import supplied the batch id (else `"NEW_EMPLOYEE"`, from the add-employee form), with reason "Set in the bulk import" and `effectiveFrom` = the employment date. No end date is passed. A proposal refused at that point stops the employee being created too (the code says so), which is why the parser must drop a gross it cannot give an end date to *before* it reaches this call (4.2), never rely on this call to refuse it.
- **The rule for the workbook** (`src/server/services/pay-rate-proposals.ts`, `checkProposal`, lines 39 to 45): for `ONBOARDING_OVERRIDE` a missing `effectiveTo` throws; an `effectiveTo` that is not a valid date or is not after `effectiveFrom` throws for **every** source. The column `PayRateProposal.effectiveTo` already exists, and approval copies it to the end date of the pay rate it makes (`approvePayRate`), which the pay run already honours (`src/server/services/rates.ts` uses `isEffective` from `src/lib/dates.ts`). An already-expired proposal cannot be approved. So **no migration is needed**.
- **Other ways in, not in scope:** the single proposal on an employee's record (`MANUAL`) and the add-employee form (`NEW_EMPLOYEE`) keep an optional end date. The founder's decision names the CSV import only.
- **No warning exists for a pay rate that is about to end.** Nothing in the code today tells anyone that a person's rate ends next month (searched for it on 2026-12-18; the only "expired" check is the one on approval).
- **What happens on the day after the end date** is the existing behaviour of an employee pay rate that ends with no replacement: the person has no pay rate and the pay run reports a finding (`NO_RATE`) for them, as for any person without a rate. I have not run that case against the code in this step; the build's tests will pin it (section 5, test 6).

## 3. The thing to look at before building

The workbook's expiry was decided for a **guard's personal gross**, which is an *exception* to the contract rate (the guard is normally paid contract rate times the operative share). The employee CSV import is different: its own help text says the Monthly Gross is "only for staff paid a personal monthly gross, not from a client contract rate", and the 3b plan sends **back-office staff** to this import because they are not on any client site. For them the personal gross **is the normal salary**, not an exception. If every imported gross must expire, **every office salary ends on a date**, and on the next day that person has no pay rate until someone approves a new one.

That is a pay rule, so I am not choosing it. The options:

| Option | What the import does | Good | Risk |
|---|---|---|---|
| **A. Literal (recommended as the base, with the safety net in section 4.4)** | Every row with a Monthly Gross needs an end date, whoever the person is. | Exactly what was accepted. No grey area, nothing permanent by accident. | Office salaries end on a date. Someone must renew each one in time. Without a warning that is a missed-pay trap, so the safety net is part of the plan. |
| **B. Only where it is an exception** | The end date is required only when the person's category is paid from a contract rate (guards); office staff keep an open-ended gross. | No renewal burden for salaries. | The import must know which categories are "contract-rate" categories, and there is no such flag on `EmployeeCategory` today (it would be a new setting, so a migration and a decision). A mislabelled category lets a permanent exception through. |
| **C. A default end date** | The column is optional; blank means "end of the current financial year" (or 12 months). | Few refused rows. | A blank cell silently becomes a pay end date that nobody typed. Hard to defend in an audit. |

My recommendation is **A with the safety net**: it is the decision as accepted, it needs no new setting, and the safety net (4.4) is what makes an ending salary safe. **If the founder prefers B, this plan changes (a migration and a setting) and comes back for another go.**

## 4. Design (option A)

1. **A new column "Pay Ends"** in `IMPORT_COLUMNS` (key `payEnds`, optional as a column, aliases such as `payends`, `payrateends`, `lastdayofpay`), with a plain help text: "Required whenever Monthly Gross is filled. The last day the gross applies (a date). It does not continue by itself after that day." It appears in the CSV template and the Excel template (both are built from `IMPORT_COLUMNS`).
2. **The check, in the file parser** (`employee-import.ts`, next to the Monthly Gross check): a usable Monthly Gross with **no** Pay Ends, an unreadable date, or a date that is not after the person's pay start (the employment date, the same `effectiveFrom` the proposal gets) is reported exactly as an unusable gross already is: **a warning, the person is saved without a pay rate, no proposal is made**, with a message saying what to fix and where to set the pay rate afterwards. I recommend the warning (not a refused row) because it is the established behaviour for every other unusable gross, and refusing the whole row would lose the person's other data. **To confirm (question 1).**
3. **The proposal** gets the end date: the employee schema (`employeeSchema`, `src/server/services/employees.ts`, where `monthlyGross` is declared) gains an optional `payEnds` date; `createEmployeeInTx` passes `effectiveTo` to `recordProposal`, and `checkProposal` requires it when the source is `IMPORT` (the same rule and the same sentence style as for `ONBOARDING_OVERRIDE`). This is the server-side control; the parser check is the friendly one. A direct call without it throws, so the rule cannot be bypassed by another caller.
4. **The safety net for a pay rate that ends:** a **warning in the payroll check** (the People check before calculating, `src/server/services/payroll-precheck.ts`, and the run's own findings, which must stay identical, as that file's key test requires) for a person whose pay rate ends within the period or the next period: "This person's pay rate ends on DD Month YYYY. Without a new one they cannot be paid after that day." This is **new behaviour for every pay rate with an end date, not only imported ones**. It is a warning only: it changes no figure and blocks nothing. It is a separate small piece (4.4) so it can be reviewed on its own; the expiry rule (4.1 to 4.3) must not ship without it, because shipping the rule alone creates the missed-pay trap in section 3.
5. **Audit:** the existing `PAY_RATE_PROPOSED` entry already lists `effectiveTo` among the changed field names when one is set. No personal value goes in the log.
6. **What does not change:** the approval step (a second person, same as today), the add-employee form, the single proposal, the workbook rule, any amount, any rounding, any statutory setting. Existing proposals and pay rates already saved without an end date are **left as they are** (no back-filling, no migration): the rule applies to rows imported from now on.

## 5. Tests first (they must fail before the change and pass after)

Synthetic data only (invented names, `@x.test` emails, invented account numbers).

1. **Unit, parser** (`tests/unit/employee-import-gross.test.ts` or a new file beside it): gross with a valid Pay Ends gives `payRate` with the end date; gross with no Pay Ends gives a warning, no `payRate`, the person still present; unreadable date, a date equal to or before the start, and a date in another format (`dd/mm/yyyy`, as the Employment Date accepts) each behave as stated; Pay Ends without a gross is ignored with a note.
2. **Unit, template:** the CSV and Excel templates contain the new column with its help text.
3. **Integration, service** (`tests/integration/employee-import.test.ts`, `pay-rate-entry.test.ts`): an `IMPORT` proposal with no `effectiveTo` is refused by `checkProposal`; with one it is stored, and approval makes a pay rate with that end date; `NEW_EMPLOYEE` and `MANUAL` proposals with no end date are **still accepted** (the scope stays narrow).
4. **Integration, end to end:** a CSV row with gross and end date, approved by a second person, is paid in a period before the end date and **not** in a period after it (the finding appears).
5. **Warning (4.4):** a person whose rate ends inside the period gets the warning in both the People check and the run, with the **same code, severity and wording** (the existing equality test is extended, not weakened); a person whose rate has no end date gets none; a rate that ended long ago gets none.
6. **The day after:** pin what happens on the first day after the end date (no rate, the existing `NO_RATE` finding), so the plan's one unverified claim in section 2 becomes a tested fact.
7. **Isolation:** every new test that creates open payroll periods uses its own company (`isolatedOrg()`), never the shared demo company (the lesson of #387).

## 6. Questions for the founder: ANSWERED 2026-12-18, all four as recommended

1. **A row with a gross but no end date: a warning (the person is saved with no pay rate) or a refused row?** ANSWER: the warning, as for every other unusable gross.
2. **Option A, B or C in section 3?** ANSWER: A, with the safety net.
3. **Is the warning for a pay rate that is about to end (4.4) wanted for every pay rate with an end date, or only imported ones?** ANSWER: every one.
4. **How far ahead does it warn?** ANSWER: when the rate ends in the period being checked or the one after it (no new setting).

## 7. Documentation to update with the build (rule 14)

`docs/RELEASE_NOTES.md` (plain words, no migration), `docs/data-dictionary.md` (the `PayRateProposal.effectiveTo` and `source` descriptions), `docs/plans/bulk-onboarding-3b-staff.md` section 0 (the "my reading, please confirm" on decision 8 becomes "confirmed 2026-12-18, applies to the CSV import too"), `docs/plans/bulk-onboarding.md` row 12 ("To confirm" becomes "confirmed 2026-12-18: gross"), the import page's help text and the walkthrough if it shows the template.

## 8. What I am NOT doing

No change to the add-employee form, the single proposal, hourly pay, the workbook, or any existing saved pay rate. No back-filling of end dates. No new setting, no migration. No change to who may propose or approve.

## 9. Risks and what I have not verified

- The main risk is section 3 (a salary ending with nobody renewing it). Option A ships only with 4.4.
- I read the code but ran nothing in this step. The "day after" behaviour and the exact wording of existing messages are read, not tested.
- The size: the parser and server rule are small; the warning (4.4) touches the People check and the run together and is the larger, more careful piece. If the founder wants the smallest first step, the order is: tests, 4.1 to 4.3 and 4.4 in the same pull request (not apart, for the reason in 4.4).
