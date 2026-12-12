# Plan: payroll internal-control enhancement (phase 2 of payroll governance)

Status: **plan only, nothing built from it.** Written 2026-12-11 from the founder's "Payroll Internal Control Enhancement Requirements". It sits on top of `payroll-governance-plan.md` (steps 0 to 4b, all merged) and `payroll-controls-plan.md` (reversal runs, still waiting on answers 11 to 20). Every statement about the current code below was checked against `main` on 2026-12-11 (file and function named); a "not found" means I looked and did not find it, not that it cannot exist.

Rules that apply to everything below: tests first for pay, approval, access, audit and payment code; a migration is reversible, non-destructive, rehearsed on a copy of the seeded database, and needs the founder's "go" before it is written; existing payroll records and decisions are never rewritten; new behaviour is prospective.

## 1. How the requirements map to what exists

| # | Requirement | State on main | Gap |
|---|---|---|---|
| 1 | Separate permissions for prepare, review, approve, payments, reconciliation, governance report | Five exist: `payroll.run` (prepares, submits), `payroll.review`, `payroll.approve`, `payroll.lock`, `payment.manage`; `payroll.controls.report` (PR #344). Reconciliation is covered by `payroll.run`/`payment.manage`/`reconciliation.waiver`, not by a permission of its own. | No separate **reconciliation** permission. Map the requested names onto the existing ones; do not add a second set. |
| 2a | Preparer cannot review or approve own run | `reviewRun` refuses a preparer unless the company is small; `approveRun` refuses anyone in `preparedByUserIds` or the submitter (`payroll.ts`). | None for approval. Review by the preparer is allowed in a small company by the founder's step 2b rule (then someone else must approve). |
| 2b | **Reviewer cannot approve the same run** | `approveRun` refuses the reviewer only when the review was a self-review (`selfReviewed`). An independent reviewer CAN approve. | **Gap.** Needs `reviewedByUserId` in the approval refusal. Effect: a company needs three people for prepare, review, approve; a two-person company must use the self-review route (preparer reviews, the other approves). See decision D3. |
| 2c | Approver cannot prepare or review the same run | The approver cannot calculate once the period is APPROVED (frozen). Before approval, the person who then approves is refused if they prepared. | Covered once 2b is done. |
| 2d | Payment releaser cannot certify payment reconciliation | `PaymentBatch.paidByUserId` is recorded (step A1). `payroll-tie-out.ts` does not look at it. | **Gap.** Refuse the tie-out for anyone who released any payment batch of the run. |
| 2e | Changes to approved payroll invalidate approval | `runPayroll` refuses once the period is APPROVED or later ("use a supplementary payroll"); `sendRunBack` clears the review, submission and approval and withdraws sole-operator exceptions. A recalculation while PENDING_APPROVAL goes back to Calculated. | Largely covered. To verify with a test per route: a change to figures reachable by another action (client inputs, adjustments, supplementary payroll) cannot alter an approved run. |
| 2f | No self-approval of salary or bank-account changes | `pay-rate-proposals.ts` (proposer and the employee themselves are refused), `change-requests.ts` (requester and the employee themselves are refused). | Covered. Add one test per path that names the rule. |
| 3a | Platform Super Admin excluded from the payroll-user count | Done in PR #344. | None. |
| 3b | **Platform Super Admin has no routine tenant payroll permissions** | `SUPER_ADMIN` still holds `payroll.run`, `payroll.approve`, `payroll.lock` and `payment.manage` (checked by `can()`); it is excluded from `payroll.review`, the waiver and the report. About 50 test files and 10 source files mention the role. | **Gap, large blast radius.** See decisions D1 and D2. |
| 3c | **Break-glass support access**: explicit, time-limited, authorised, audited; never counts as independent review or approval | Not found. `StaffClientAccess` is a bureau-staff table, not this. | **New table and service.** See D2. |
| 4a | Review required defaults ON for new tenants | On for companies created by `onboardClient` (step 2b); off for companies that already existed. | Companies created by other routes (platform sign-up, if any) to check. |
| 4b | Migrate existing tenants prospectively | The `payrollReviewRequired` switch exists per company, set by the platform administrator with a reason (audited). Changing it never touches past runs. | A one-off, per-company, approved switch-on (D4). No back-fill of history. |
| 4c | Documented review: reviewer, timestamp, **outcome, comments, unresolved exceptions** | Reviewer and timestamp are stored on the run, status history records each step. | **Gap.** A review record (outcome: passed or returned; comments; the list of unresolved findings at review time). New table `PayrollReviewRecord`, append-only. |
| 5a | Payments only from the approved payroll version | `createPaymentBatches` requires status LOCKED and reads the run's current records. | **Gap.** Store at approval a fingerprint of the figures (count, total net, hash of the lines); check it at lock and again when batches are created. |
| 5b | Validate beneficiary count and total against approved payroll | Not found (count and total are taken from the same records, so they cannot disagree with themselves). | **Gap**, as 5a. |
| 5c | Detect duplicate employees and duplicate payment references across batches | Not found. | **Gap.** Duplicate employee, duplicate account number across different employees, duplicate reference. |
| 5d | Block release when critical payment exceptions exist | Critical findings (step 4a) block waiver, tie-out and period close; they do not block creating or releasing payments. | **Gap.** Hold on create and on `markBatchPaid`, including the duplicate checks of 5c. |
| 5e | Track successful, failed, rejected, outstanding separately; PAID only when none outstanding | `PaymentStatus` has PENDING, PAID, FAILED. `markBatchPaid` marks every transaction in a batch paid at once; the run moves to PAID when every batch is PAID. The derived payment state (step 2a) has UNPAID, PROCESSING, PARTIALLY_PAID, PAID, FAILED. | **Gap.** Per-transaction outcome from bank evidence: PAID, FAILED, REJECTED, with PENDING as outstanding; the batch and run are PAID only when no transaction is outstanding, failed or rejected. |
| 6 | **Two reconciliation stages** | One stage: the tie-out of payslips, ledger and bank (step 2a) sets RECONCILED. `reconcileBatch` matches a bank statement per transaction. | **Gap, new design.** See section 3. |
| 7a | Critical findings block relevant payment, reconciliation and period-close actions | Block waiver, tie-out and period close (4a, 4b). | Payment actions: see 5d. |
| 7b | Critical findings cannot be waived | A waiver cannot be requested or approved while a critical finding is open on the payroll (4a). | Covered. |
| 7c | Waiver needs reason, **evidence**, independent approval, **responsible owner** and due date | Reason, independent approval and due date exist. | **Gap.** Evidence reference and a named responsible owner. Migration (two columns). |
| 7d | A waiver never changes a payroll to RECONCILED | Built and tested (4a). | Covered. |
| 7e | **Overdue follow-ups escalated** | Overdue follow-ups are shown in the owner's report and as a blocker at period close. | **Gap.** An escalation: a notification to the Tenant Owner and the Auditor at overdue, and again after a set number of days. |
| 8 | Sole-operator exception | Built (3b): exactly one eligible internal user at request time and again at approval, a run-specific acknowledgement, audit record, independent review within five working days, withdrawal when a second user is added; history is kept. | Small: public holidays are not skipped in the five days (open question since 3b); an external user no longer ends the exception (decision of 2026-12-11). |
| 9 | Governance report | Built in PR #344 with PDF and Excel. | **Add:** conflict detection (a person who holds incompatible permissions, or who both prepared and released on one run), payment and reconciliation activity, resolution evidence, and a snapshot timestamp (the generation time is there; add it explicitly as "snapshot at"). |
| 10 | Ten acceptance tests | See section 4. | |

## 2. Proposed order (small pull requests, each with its own tests and rehearsal)

1. **P1: separation of duties on the run (no migration).** Reviewer cannot approve (2b); releaser cannot certify the tie-out (2d); tests for 2c, 2e, 2f; the owner's report gains conflict detection. Acceptance tests 1 to 4 and the conflict part of the report.
2. **P2: platform administrator without payroll rights (no migration).** Remove `payroll.run`, `payroll.approve`, `payroll.lock` and `payment.manage` from `SUPER_ADMIN` after D1 and D2; update the roughly 50 tests that use the role to run payroll to use a company role instead. Acceptance test 9.
3. **P3: break-glass support access (one migration).** `SupportAccessGrant`: company, platform user, scope, reason, requested by, authorised by (a Company Administrator of that company, never the same person), starts, ends (at most 24 hours, default 4), revoked at, used count. The grant is the only thing that lets platform staff read a company's sensitive records; it never carries `payroll.review` or `payroll.approve` and never counts as an independent review or approval. Every use is audited.
4. **P4: review record (one migration).** `PayrollReviewRecord` (outcome, comments, unresolved findings at the time), required before approval when review is on.
5. **P5: payment integrity (one migration).** Approved fingerprint on the run; checks at lock and batch creation; duplicate checks; the payment hold; per-transaction outcomes (PAID, FAILED, REJECTED, outstanding); the run is PAID only when nothing is outstanding. Acceptance test 5.
6. **P6: two-stage reconciliation (one migration).** See section 3. Acceptance tests 4 and 7.
7. **P7: waiver evidence, owner, escalation (one migration).** Acceptance test 7, escalation notices.
8. **P8: prospective switch-on for existing companies (no migration).** A guarded action for the platform administrator, per company, with a reason; acceptance test 10 (history unchanged).

Each of P3 to P7 comes with a rehearsal on a copy of the seeded database (up, down, up, row counts identical) before it is offered to you, as for 4a and 4b.

## 3. Two-stage reconciliation (the largest design question)

Today one tie-out compares payslips, ledger and bank figures and moves the run to RECONCILED. The requirement is two independent stages:

- **PRE_PAYMENT_RECONCILED**: approved payroll, payroll ledger and the **generated payment file** agree to the kobo (count and total, and per line). Done before release. Certified by someone who is not the preparer and not the approver.
- **PAYMENT_RECONCILED**: payroll, ledger and the **actual bank or payment confirmation evidence** agree. Done after release. Certified by someone who did not release the payment.

Proposal (to confirm in D5): keep `RECONCILED` as the existing end state and make it mean PAYMENT_RECONCILED; add the pre-payment stage as two columns on the run (`prePaymentReconciledAt`, `prePaymentReconciledByUserId`) plus its own audit action, not as a new run status, so the lifecycle helpers, the period-close checks and archiving keep working unchanged. Batches cannot be released until the pre-payment stage is certified (when payroll controls are on). A waiver never certifies either stage (already true for RECONCILED).

## 4. The ten acceptance tests

| # | Test | Where it will live | Built by |
|---|---|---|---|
| 1 | A preparer cannot approve their own run | `payroll-review.test.ts`, `payroll-separation.test.ts` | P1 (exists in part; add the explicit case) |
| 2 | A reviewer cannot approve the same run | `payroll-separation.test.ts` | P1 |
| 3 | An approver cannot alter the approved payroll without restarting approval | `payroll-separation.test.ts` | P1 |
| 4 | A payment releaser cannot certify payment reconciliation | `payroll-tie-out.test.ts` | P1 and P6 |
| 5 | Duplicate beneficiaries trigger a payment hold | `payment-integrity.test.ts` | P5 |
| 6 | Critical findings prevent period closure | `payroll-archiving.test.ts` (exists) | built in 4a and 4b |
| 7 | Waivers never imply reconciliation | `reconciliation-waiver.test.ts` (exists) | built in 4a; extended in P6 for the two stages |
| 8 | Sole-operator eligibility is checked against the user count at request time | `sole-operator.test.ts` (exists) | built in 3b |
| 9 | Platform Super Admin excluded from the count and has no routine tenant payroll permissions | `small-company.test.ts` (count, built) and `permissions` test (rights, P2) | count in PR #344, rights in P2 |
| 10 | Historical records and decisions unchanged after a control configuration change | `payroll-controls-switch.test.ts` | P8 (partly in step 1) |

## 5. Decisions I need from the founder

- **D1. Remove the platform administrator's payroll rights?** Recommended: yes (`payroll.run`, `payroll.approve`, `payroll.lock`, `payment.manage`). Effect: platform staff cannot run, approve, lock or pay any company's payroll, including a bureau's clients and the demo company, unless a break-glass grant exists for sensitive reads. Who then operates the demo company? (A Company Administrator of the demo.) Needs your explicit yes because it changes who can do what everywhere.
- **D2. What may break-glass access allow?** Recommended: read-only access to named sensitive areas of one company, for at most 24 hours, authorised by a Company Administrator of that company (never the platform user themselves), with a reason, and revocable. It would never allow approving or reviewing a payroll. Alternative: allow support to act on a company's payroll under a grant; I advise against it because it makes the platform administrator a payroll user again.
- **D3. Reviewer cannot approve.** Recommended: yes. Consequence: a company with exactly two payroll people runs prepare, self-review, approve (the small-company route); a company with three or more can use three different people. Confirm you accept that a two-person company cannot have its second person review and then the first approve.
- **D4. Existing companies.** Which should be switched to "review required", and when? Recommended: you choose per company; the platform does nothing automatically.
- **D5. Two-stage reconciliation shape.** Confirm the proposal in section 3 (columns on the run, `RECONCILED` meaning payment-reconciled). Alternative: two new statuses; more disruptive.
- **D6. Escalation.** Who is notified when a follow-up is overdue, and after how many days again? Recommended: the Tenant Owner and the Auditor at the due date, and again after five working days.
- **D7. Payment outcomes.** Which evidence marks a transaction PAID, FAILED or REJECTED? Recommended: the bank statement upload that already exists (`reconcileBatch`), extended with a status column, plus a manual mark with a reason by the releaser's colleague. Confirm.
- **D8. Reconciliation permission.** Do you want a separate `payroll.reconcile` permission (held by Finance and not by the person who releases payment)? Recommended: yes.

## 5a. Decisions recorded (founder, 2026-12-11)

- **D1: yes.** Remove the platform administrator's ability to calculate, approve, lock and pay out tenant payrolls (all routine tenant payroll transaction permissions). Platform administrators are not counted as company payroll users (done in #344). Platform-level administration and technical support functions are kept.
- **D2: option 1.** Read-only break-glass access: company-specific; named data areas and an explicit reason; default 4 hours, maximum 24; authorised by the company's Company Administrator; requester, authoriser, scope, start and end times and every access are logged. It never permits payroll preparation, review, approval, payment or reconciliation. **This approves the design only. The new table (migration) needs a separate explicit go before it is written or run.**
- **D3: yes, with a limited exception.** Reviewer and approver are separate people for companies with three or more eligible payroll users. For exactly two, the small-company route is allowed: the preparer self-certifies (self-review), and the second person independently examines the payroll evidence and approves. That is recorded as a **compensating control, not independent review**, is identified in the governance report, and is never presented as three-way segregation of duties. The second person must record that they examined the evidence before approving.
- **D5: yes.** Two columns on the payroll run: `pre_payment_reconciled_by` and `pre_payment_reconciled_at`. Payment release is blocked until that certification exists. `RECONCILED` remains the final post-payment state and is assigned only after actual payment evidence has been checked. (Migration: separate go.)
- **D4, D6, D7, D8:** not yet answered; my recommendations in section 5 stand until you say otherwise.

Standing condition: no database migration or destructive operation is run without a separate explicit approval. P1 (separation of duties, no migration) and P2 (platform administrator rights, no migration) are the pieces that can proceed without one.

## 6. Not in this plan

Reversal runs (waiting on answers 11 to 20 of `payroll-controls-plan.md`); a back-fill of historic payrolls; tenant materiality limits; public holidays in working-day counts; anything that supersedes a payroll.

## 7. Risks I can already see

- **P2 is the riskiest change**: about 50 test files and ten source files use the platform administrator role, and the demo company is probably operated by it. It should be its own pull request with its own full run.
- **P5 and P6 touch pay and payment code**: each needs the explain-back note and your review before merge, and a migration rehearsal.
- **Three people are needed** for the full separation (prepare, review, approve) once D3 is accepted; companies with fewer rely on the small-company route, which is reviewed by the owner's report.
