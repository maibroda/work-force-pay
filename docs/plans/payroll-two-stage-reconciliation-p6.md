# Payroll controls P6: two-stage reconciliation (plan, nothing built)

Written 2026-12-13. Requirement 6 of `docs/plans/payroll-controls-phase2-plan.md`, acceptance tests 4 and 7, and your decision D5 of 2026-12-11. This is a plan only: no code and no migration exist yet. P6 touches reconciliation and the release of payments, so it needs your "go" on this plan, and a second "go" for its one small migration.

## 1. The task in my words

Today there is one reconciliation, and it can be done before any money has moved: the tie-out compares the payslips, the ledger and the *payment batches* (what the system instructed), and then makes the payroll Reconciled. That proves the instructions are right. It does not prove the money went where it should. The requirement is two independent checks by two different people:

1. **Before payment (stage 1).** The approved payroll, the ledger and the payment file agree to the kobo, in count, total and line by line. Certified by someone who did not prepare, submit or approve the payroll. Until it is certified, no batch can be released.
2. **After payment (stage 2).** The payroll, the ledger and the actual evidence that the money was paid (bank statement lines, or a manual confirmation with the bank's reference) agree to the kobo. Certified by someone who did not release a payment. Only this stage makes a payroll **Reconciled**.

A waiver never certifies either stage.

## 2. What exists today (read, not assumed)

- **`recordTieOut`** (`payroll-tie-out.ts`): needs `payment.manage`; the payroll must be Locked or Paid; it refuses on an open critical finding; where payroll controls are on it refuses whoever released a payment (the one exception: the company's only payroll user). It compares three figures: payslip net pay, the ledger's net-salaries-payable line, and the payments inside the payment batches (the standing ones, since P5). Equal to the kobo makes the payroll Reconciled and records who, when and the three figures.
- **The "bank" figure is the batches, not the bank.** It is what the system told the bank to pay. Nothing today checks that money actually left.
- **Payment evidence now exists (P5):** every payment has an outcome history with a source: `BANK_STATEMENT` (a matched statement line), `BATCH_RELEASE` ("the whole batch was marked paid", no bank evidence) or `MANUAL` (a person, with a reason and, if given, the bank's reference).
- **The payment file** (`PaymentFileExport`) records the row count, total, who was left out and a checksum of each file made, but it is not compared with the batches or the payslips by anything.
- **A waiver** (`reconciliation-waiver.ts`) lets a period close without the payroll being Reconciled. It never changes the status (already tested). Period close and archiving accept Reconciled **or** an approved waiver (`archiving.ts`).
- **Open critical findings** block the waiver, the tie-out and period close. They do **not** block making or releasing payment batches (P5 added a hold for payment exceptions, which is a separate list). See finding F1 below.
- Reconciled is used by: the run page's tie-out panel, the waiver panel, archiving and period close, the owner's controls report and the lifecycle helper (`run-status.ts`).

## 3. Proposed design

### 3.1 Stage 1: "reconciled before payment" (new, certified before any release)

New function `certifyPrePayment(ctx, runId)`:

- The payroll must be **Locked**, have its payment batches, and **no batch released yet** (once money has been released it is too late to certify "before payment").
- **Three figures, and per line.** Payslip net pay (payable lines), the ledger's net-salaries-payable, and the standing payments in the batches must agree to the kobo in total and in count; and each payslip's net pay must equal its payment, line by line (by payslip id, so two people who happen to be paid the same cannot mask a swap). The approved fingerprint (P5) must still match.
- **The payment file:** if a bank payment file has been made, its row count and total, plus the people deliberately left out of it, must equal the batches. Whether a file must exist at all is question Q2.
- **Who:** `payroll.reconcile` (question Q1) and not the person who prepared, submitted or approved the payroll. The company's only payroll user, who has nobody else to ask, is the same single exception as for the tie-out, recorded as such. A reviewer is **not** excluded by the rule you gave ("not the preparer and not the approver"); say if you want them excluded too (Q5).
- **Blocked by** an open critical finding, an open payment hold and a payroll with no fingerprint match, exactly as the tie-out is.
- **What it records:** your D5 columns on the run, `prePaymentReconciledBy` and `prePaymentReconciledAt`, plus the user's id (see 4), and one audit entry `PAYROLL_PREPAYMENT_CERTIFIED` with the figures in kobo and no names of employees. The payroll's **status does not change** (as you decided), so the lifecycle, period close and archiving keep working unchanged. A refused attempt writes `PAYROLL_PREPAYMENT_DIFFERENCE` with the figures, like the tie-out does.
- **The gate:** `markBatchPaid` refuses until the stage is certified, in plain words: "This payroll's figures have not been reconciled before payment. Someone other than the preparer and approver has to certify them first."

### 3.2 Stage 2: "reconciled after payment" (the existing tie-out, tightened)

`recordTieOut` becomes stage 2 and the only way to Reconciled. Changes, where the payroll carries stage-1 controls (see 3.4):

- It needs stage 1 certified, **and every standing payment PAID with evidence**: an outcome from a bank statement line, or a manual outcome that carries the bank's reference. A payment whose only outcome is "the batch was marked paid" is *not* evidence. No payment may be outstanding, failed or rejected.
- The third figure is now **the evidenced payments**: the total of the standing payments that have that evidence. It must equal the payslips and the ledger to the kobo.
- Not by anyone who released a payment (existing rule, kept, including the sole-user exception).
- A waiver changes none of this: it still lets a period close, and the payroll stays at Paid.

### 3.3 The gate on critical findings (finding F1)

An open critical finding should block making and releasing payments, as requirement 7a says ("Payment actions: see 5d"), and P5 did not do that for findings (it did it for payment exceptions). I recommend closing it here with the same wording as the tie-out uses: one extra check in `createPaymentBatches` and `markBatchPaid`. Question Q3.

### 3.4 Which payrolls this applies to

- **Controls off** (the company has not switched payroll controls on): nothing changes. One tie-out, as today, with the bank figure from the batches. Existing tests for it stay as they are.
- **Controls on, payroll approved after P5 (it carries an approved fingerprint):** both stages, as above.
- **Controls on, payroll approved before P5:** it carries no fingerprint, and may already be part-released. It is **never trapped**: it keeps the single tie-out and the existing release rules. It would otherwise be impossible to certify "before payment" for money already out.

This uses the P5 fingerprint as the marker for "approved under the new rules". Question Q4 asks you to confirm.

## 4. The one migration (needs your separate "go"; nothing applied)

Reversible, additive, nothing rewritten: **three nullable columns on the payroll run**: `prePaymentReconciledBy` (name as it was), `prePaymentReconciledByUserId` and `prePaymentReconciledAt`. You decided on two; I propose three because the stage-2 and later separation checks need the person's id, not just a name (the same pair the tie-out already stores). If you want exactly two, the id would live only in the audit entry, which is harder to enforce and to report on. `down.sql` drops them (and loses who certified); a rehearsal on a copy of the dev database, up, down, up, as for P3 to P5.

No new table: the evidence for stage 2 is the outcome history P5 already keeps.

## 5. Tests first (acceptance tests 4 and 7)

- `tests/unit/prepayment-reconciliation.test.ts`: the per-line comparison (equal totals but a swapped line is refused; the count differs; the total differs by one kobo), the file comparison (rows plus left-out people), which outcomes count as evidence.
- `tests/integration/prepayment-reconciliation.test.ts`: stage 1 certified by someone who did not prepare, submit or approve; refused for the preparer, the submitter and the approver; the only-payroll-user exception recorded as such; refused after a batch has been released, with an open critical finding, with an open payment hold and when the payroll changed since approval; the release is refused before stage 1 and allowed after; a payroll with no fingerprint is not held up; controls off changes nothing; tenant isolation; platform staff can do none of it.
- Extend `payroll-tie-out.test.ts`: stage 2 refuses while a payment is outstanding, failed or rejected, or evidenced only by "batch marked paid"; accepts statement and manual-with-reference evidence; refuses the releaser (acceptance test 4); a waiver does not certify stage 1 nor stage 2 (acceptance test 7).
- I will switch each new check off by hand once and confirm a test fails, as for P4 and P5.

## 6. Explain-back (draft for the build)

Two people now sign two different things. Before any money goes out, someone who did not prepare, submit or approve the payroll signs that the payslips, the ledger and the payment file are the same, line by line: "what we are about to pay is what we approved". The system will not release a batch without that signature. After the money has gone, someone who did not release it signs that the payslips, the ledger and the bank's own evidence are the same: "what we paid is what we approved". Only that second signature makes the payroll Reconciled. A waiver lets a period close but is neither signature.
*Worked example.* July net pay is ₦12,400,000.00 for 40 people. Ade (preparer) and Bola (approver) cannot sign stage 1; Chidi in Finance does, after the 40 lines match to the kobo. Dayo releases the batches; he cannot sign stage 2. After the bank statement is loaded (39 lines paid with the bank's references, one failed and retried and then confirmed by Chidi with the bank's reference), Eze, who released nothing, signs stage 2; the payroll becomes Reconciled.

## 7. Questions for you

- **Q1 (this is the earlier D8).** A separate permission `payroll.reconcile` for both stages, held by Finance and the Company Administrator, not by the payroll officer who prepares and not by platform staff? Recommended: yes. The alternative is to keep using `payment.manage`, which the person who releases payment also holds, so the separation would rest only on the checks above.
- **Q2.** Must a bank payment file have been made before stage 1 can be certified? Recommended: yes when the company pays by file; but I do not know whether any company pays by another route (for example typing the payments into the bank's portal). If any does, the answer should be "only compare the file if one exists".
- **Q3.** Close finding F1 here: an open critical finding blocks making and releasing batches? Recommended: yes (it is a few lines; without it the rule in 7a is not met for payment).
- **Q4.** Apply the two stages only to payrolls approved after P5 (those with an approved fingerprint), leaving earlier ones on the single tie-out? Recommended: yes.
- **Q5.** Is a reviewer allowed to certify stage 1? Your rule excludes the preparer and the approver only; I propose to follow it exactly. Say if you also want the reviewer excluded.
- **Q6.** Three columns instead of two (see 4)? Recommended: three.
- **Q7.** Evidence for stage 2: a statement line, or a manual mark that carries the bank's own reference. Is a manual mark with only a reason (no reference) acceptable evidence? Recommended: no. A reference is required.

## 8. Not doing in P6 (listed, not built)

The way to correct a **rejected** payment (a payroll with a rejected payment stays Locked and cannot reach stage 2; this needs its own design: correct the bank details through the change-request path, then pay the person in a supplementary batch); waiver evidence, owner and escalation (P7); switching existing companies on (P8); reversal runs; any change to pay, tax or the ledger postings.

## 9. Findings and suggestions (not in scope)

- **F1.** Open critical findings do not block making or releasing batches (see 3.3, Q3).
- **F2.** The payment file is not compared with anything today (stage 1 would compare it).
- **F3.** The owner's controls report does not yet show the two stages; a small addition once built (it already shows who reconciled).

## 10. Risks

`recordTieOut` is a critical module: its tests are extended, not weakened, and existing tests for a company with controls off stay as they are. A payroll approved after P5 and then partly released before P6 is built would not have stage 1: the gate applies when stage 1 is built and the payroll is later released, so I will check, before the migration is applied, whether any run on the dev database is in that state.

## 11. Decisions (2026-12-13) and what was built

You said "go with your recommendations", so Q1 to Q7 are as recommended: a separate `payroll.reconcile` right (Finance and the Company Administrator); a payment file is checked where it exists and required where the company already pays by file; open critical findings now stop batches being made or released; the two stages apply only where controls are on and the payroll carries an approved fingerprint; a reviewer may certify stage 1; three columns; a manual mark counts as evidence only with the bank's own reference.

Deviations and additions found while building, for you to see:

1. **Confirming an already-paid payment.** Releasing a batch pays every payment with the source "batch released", and a paid payment was final, so a bank statement could never add evidence to it and stage 2 could never be certified. A paid payment can now be CONFIRMED by a statement line or a manual mark with the bank's reference. That adds a history row and changes no status, and a payment is confirmed once. It applies in every company (it only adds evidence).
2. **The right applies only where the two stages apply.** Where they do not (controls off, or an older payroll), the tie-out still needs `payment.manage`, so a small company's Payroll Administrator is not locked out.
3. **Order of the checks at release:** the certificate is checked before the approval fingerprint, so the reason shown is the more basic one.
4. **A waiver still compares the batches, not the evidence.** It can be asked for only when the figures differ; a payroll that is paid but not yet evidenced cannot yet be waived. This is P7's subject (waiver evidence and owner) and is left as it was.
5. **Latest payment file wins.** A payment file record is append-only; the latest one made for the payroll is the one compared.

Open, not built: the correction of a REJECTED payment (such a payroll stays Locked); the owner's controls report does not yet show the two stages.
