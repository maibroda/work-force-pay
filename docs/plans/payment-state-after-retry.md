# A payroll still reads "Payment failed" after the payment was tried again and paid

Status: **choice A and the database change approved and built, 2026-12-25.** Sections 1 to 6 are the plan as first put to the founder.

## 1. What happens today
1. One payment in a bank batch fails, and the others in that batch are paid.
2. The failed payment is tried again, in a new batch, and is paid.
3. The payroll moves to **Paid**, but its payment state still reads **Payment failed**, for good.

**Why:** a batch's status is recalculated only when a payment in it is given an outcome. Trying again does not do that, so the old batch stays Failed. The payment state is worked out from the batch statuses (`paymentStateOfRun`).

It does not happen when the failed payment was alone in its batch, or when the others were paid after it was tried again.

## 2. What it affects
| Where | Effect |
|---|---|
| Payroll page | Says "Payment failed" for a payroll that is fully paid |
| Period close | The payroll is left unarchived: "Its payment is not complete (payment failed)" |
| Payroll calendar | Once tied out, the pay date shows as not done |

Pay, tax and payment amounts are not affected.

## 3. Choices
| | Change | Good | Cost |
|---|---|---|---|
| A (proposed) | When working out the payroll's payment state, judge a batch that holds a replaced payment by the payments still standing in it | A few lines in one place; also corrects payrolls already affected; no migration; batch records untouched | The batch list still shows the old batch as Failed |
| B | Recalculate the old batch when the payment is tried again | Batch list and payroll agree | The batch then reads Paid although one of its payments failed; affected payrolls need a data update |

## 4. Questions for the founder
1. A or B? (Proposed: A.)
2. Between trying again and the new payment being paid, what should the payroll read? Today: "Payment failed". Under A: "Partly paid". (Proposed: Partly paid.)

## 5. Tests
| Test | File | Today |
|---|---|---|
| Still reads Failed while the failed payment has not been tried again | `payroll-tie-out.test.ts` | passes (guards the fix) |
| Reads Paid once the new payment is paid | `payroll-tie-out.test.ts` | fails |
| Counts as paid on the payroll calendar once tied out | `payroll-tie-out.test.ts` | fails |
| Is archived when the period is closed | `payroll-archiving.test.ts` | fails |

The archiving test file's set-up also takes an optional list of banks, so two people can share one batch. No existing test changes what it expects.

Measured on a private test database (2026-12-25), the two files: 3 tests fail for the reasons above, 44 pass.

A test for question 2 is added once it is answered.

## 6. Not covered
A payroll already left unarchived by this would stay so unless its period is reopened and closed again (from reading the code; not tested).

## 7. Found while building: the database has its own rule
The founder approved A, with "Partly paid" between trying again and the new payment being paid. A is built in `paymentStateOfRun`; the label and the calendar tests pass.

The database refuses to archive a payroll unless **every** payment batch reads Paid (migration `20270212090000_payroll_archiving`). This was missed when A was described as needing no database change.

- **Shared batch:** with A alone, the app now tries to archive and the database refuses, so the **period close fails**. Today the payroll is left unarchived and the period closes. A must not be released without the change below.
- **Payment alone in its batch:** this fails already, on the code before this change. The app reads the payroll as Paid, the database refuses, and the period close fails (verified by test).

**Proposed:** a reversible migration so the database asks what the app asks: there is a payment batch, and every payment that has not been replaced by a retry is paid.

**Without a migration:** the app could refuse in the same cases as the database, with a clear reason. The close would work, but these payrolls could never be archived.

## 8. The database change, as built
Migration `20270302090000_archiving_retried_payment` replaces the archiving guard function; only its payment check differs. A batch holding no replaced payment is judged by its own status, as before; one that does is judged by the payments still standing in it, as the app does.

Checked on a private test database (2026-12-25): it applies; `down.sql` returns the function to exactly its earlier text; it applies again; no rows changed. Two tests confirm the database still refuses while a new payment is unpaid, or a rejected one stands beside a replaced one.

**Not applied to the development database.**

Full run (2026-12-25): type check and lint exit 0; 583 test files passed, 7151 tests passed, 7 todo. On screen, on the private test database: a 30-payment payroll with one payment failed and tried again read Partly paid, then Paid, and was tied out. Closing the period was checked by tests, not on screen.
