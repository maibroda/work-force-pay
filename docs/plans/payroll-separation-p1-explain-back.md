# Explain-back note: separation of duties, piece P1 (no migration)

Plan: `docs/plans/payroll-controls-phase2-plan.md` (PR #345). Decisions: founder, 2026-12-11 (D3).

**What the code now does, step by step**

1. **The reviewer cannot approve.** When someone presses Approve, the system checks, in this order: you are not the preparer or the submitter; you did not review your own payroll; and, new, **you did not review it at all** (where payroll controls are on). So preparing, reviewing and approving are three different people.
2. **Exactly two payroll people: the small-company route.** If the second person did the review, the system refuses with a message that says to send the payroll back and use the small-company route. In that route the **preparer reviews their own payroll (self-certifies)** and the **second person approves**.
3. **The compensating control.** In that route the approver must type what they examined (the register, the variance explanations, the net pay list), at least 20 characters. That text is stored in the audit log with `reviewKind: COMPENSATING_CONTROL` and the words "not independent review". An independent review is stored as `INDEPENDENT`; the sole-operator exception as `SOLE_OPERATOR_EXCEPTION`.
4. **Changing an approved payroll restarts everything.** This already worked and is now pinned by a test: an approved payroll cannot be recalculated; sending it back clears the review, the submission and the approval, and all three steps are done again.
5. **The person who released a payment cannot certify the reconciliation.** The tie-out (Paid or Locked to Reconciled) refuses anyone who marked a payment batch of that payroll as paid, where payroll controls are on. If the company has only one eligible payroll person, they may do it, and the audit entry says `releaserCertified`.

**Worked example.** Three people: Ada prepares, Bola reviews, Chidi approves. Bola tries to approve and is refused ("You reviewed this payroll"). Chidi approves; audit says `INDEPENDENT`. With only Ada and Bola: Ada reviews her own run (marked self-reviewed), Bola types "Read the register, variances and net pay list against last month", approves; audit says `COMPENSATING_CONTROL`. If Bola had reviewed it, he would be told to send it back.

**What could go wrong.** A company with two payroll people who used independent review plus the same person approving will now be stopped: they must use the small-company route. Companies that have not switched payroll controls on are unchanged (the rules apply only where review is required). The governance report does not yet show the compensating-control flag; that is a small follow-up.

**Which tests prove it.** `tests/integration/payroll-separation.test.ts` (reviewer refused; two-person route needs a real examination; audit kinds; restart after change; releaser refused, partial releaser refused, controls-off unchanged, sole user allowed). Existing suites updated where the same person reviewed and approved (`acceptance-threeroots`, `small-company`, `policy-activation-payroll`, `verified-settings-gate`, and the demo client seed).
