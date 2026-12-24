# A tie-out should wait until the payroll is paid

Status: **choice A approved and built, 2026-12-24.** See section 7. Sections 1 to 5 are the plan as it was put to the founder.

## 1. What happens today
A locked payroll can be tied out, and so shown as Reconciled, before any payment batch is marked paid. The "bank" figure is what the batches instruct, not what was paid.

This was designed on purpose: `payroll-governance-plan.md` (payment state separate from status) and `payroll-two-stage-reconciliation-p6.md` section 3.4 ("controls off: nothing changes"). Where the two stages apply, the second stage already needs bank evidence for every payment, so **only companies without payroll controls (and payrolls approved before the two stages) are affected**.

## 2. Choices
| | Rule | What it gives | Cost |
|---|---|---|---|
| A (proposed) | No tie-out until every standing batch is marked paid | Reconciled at least means someone said it was paid | Small; reverses part of the earlier design |
| B | Bank evidence for every company | Reconciled means the money is proved paid | Much larger; needs a second person in small companies |
| C | Keep the rule, change the wording ("Reconciled, not yet paid") | Nothing is hidden | The check still passes without payment |

Under A, **Mark paid is still only a button**, not proof. Only B gives proof.

## 3. The change under A
- One check in `recordTieOut`: the payment state of the run must be Paid. The refusal says how many batches are not yet marked paid, and the attempt is audited like any other difference.
- The check must not go into `tieOutFigures`' problems: the certificate before payment reads them, and would then be impossible.
- The payroll page offers "Record tie-out" only once the payroll is paid, and says why before then.
- The manual chapter "After approval" is updated to match.
- No migration. No pay, tax or payment amount changes. Payrolls already Reconciled stay as they are.

## 4. Questions for the founder
1. A, B or C? (Proposed: A.)
2. Demo companies cannot mark a batch paid, so under A they could never tie out. Let demo companies keep today's behaviour? (Proposed: yes.)
3. The existing tests that tie out before paying assert today's design. May they be changed to pay first? (Needed for A; see section 5.)

## 5. Tests
Two new tests at the end of `tests/integration/payroll-tie-out.test.ts`, failing today.

Measured on a private test database (2026-12-24):
- Today: the 2 new tests fail; the other 16 in that file pass.
- With a temporary trial of rule A (then removed): the 2 new tests pass and **11 existing tests fail** out of 121 across the six files that tie out, in four files:
  - `payroll-tie-out.test.ts` (4): tie out, or check the calendar, before paying.
  - `reconciliation-waiver.test.ts` (4): tie out before paying, as a step towards what they test.
  - `payroll-archiving.test.ts` (2): need a Reconciled payroll that is not paid. Under A that only arises for payrolls tied out before the change, so they would set it up as old data.
  - `prepayment-reconciliation.test.ts` (1): states outright that with controls off a tie-out works before or after payment.

Each would be changed to pay first, or to build the old state directly. None would be deleted.

## 6. Noticed, not in this plan
A payment with no account number cannot be matched to a bank statement, so a two-stage payroll that has one may never be reconciled. From reading the code only; not tested.

A payroll whose failed payment was tried again and paid is Paid, but its payment state still reads **Payment failed**: the old batch keeps that status. Verified on a private test database (2026-12-24). The same reading is used by archiving at period close and by the payroll calendar, so from the code (not tested) such a payroll would not be archived. It was so before this change.

## 7. As built (2026-12-24)
The founder approved A, demo companies unchanged, and changing the existing tests.

Two differences from section 3, found while building:
- **Payments are counted, not batches.** A batch keeps a Failed status after its failed payment is tried again, so a check on batch status would have blocked such a payroll for good. The rule now is the one that moves a payroll to Paid: every payment that stands is marked paid.
- **The waiver refusal is reworded.** For an unpaid payroll whose figures agree it said "can be tied out now".

**Consequence:** a rejected payment cannot be tried again, so a payroll that has one can be neither tied out nor waived (the figures agree). Companies with the two stages already have this. Where payroll controls are on and the payroll was approved before the two stages, the period-close check would then stop the close (from the code; not tested).
