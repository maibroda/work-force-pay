# Payroll controls P5: payment integrity (plan; built on branch controls-p5-plan, migration not applied)

Written 2026-12-13. Requirements 5a to 5e of `docs/plans/payroll-controls-phase2-plan.md`; acceptance test 5 ("duplicate beneficiaries trigger a payment hold"). You approved this plan on 2026-12-13 ("go with your recommendations"). It is now built; the one migration is written and rehearsed but NOT applied to the dev database, which needs your separate go.

## 1. The task in my words

Make sure the money that is released is exactly the money that was approved, and that a payment problem stops the release instead of being noticed later.

1. **5a and 5b: payments come only from the approved payroll.** When a payroll is approved, store a *fingerprint* of it: how many people are paid, the total net pay, and a sealed digest of every line (who, how much, to which account). Check the fingerprint again at lock and again when the payment batches are made. If anything moved after approval, refuse and say what differs.
2. **5c: duplicates.** Detect the same employee paid twice in one run (across batches), the same bank account number under two different employees, and a repeated payment reference.
3. **5d: the payment hold.** A critical payment exception puts a hold on the run: batches cannot be made, and `markBatchPaid` is refused, until the exception is resolved by someone with the right and a written reason. The hold is recorded and audited.
4. **5e: each transaction has its own outcome.** Today a batch is marked paid as a whole, and every transaction in it becomes PAID at once. The change: each transaction ends PAID, FAILED or REJECTED, with PENDING meaning outstanding. A batch, and then the run, is PAID only when no transaction is outstanding, failed or rejected.

## 2. What exists today (read, not assumed)

- `createPaymentBatches` (payments.ts): needs status LOCKED, reads the run's *current* records, groups by bank, writes one `PaymentBatch` per bank and one `PaymentTransaction` per person. It does not compare anything with what was approved, and it checks no duplicates.
- `markBatchPaid`: marks every transaction in the batch PAID in one step and invents a bank reference (`batchNumber-xxxxxx`). When no batch is unpaid, the run moves LOCKED to PAID (an already-reconciled run keeps its status). It does not look at findings.
- `reconcileBatch`: matches a bank statement CSV on account number plus amount, ticks `reconciled`. It compares money with `Math.abs(a - b) < 0.01` on numbers, which is not the exact-money rule (finding F1 below, not part of P5 unless you say so).
- `PaymentStatus` has PENDING, PAID, FAILED. The derived payment state (governance step 2a) already reads UNPAID, PROCESSING, PARTIALLY_PAID, PAID, FAILED from these.
- `PaymentFileExport` already records a checksum of the bank file that was produced. That proves what file left the system, not that it matched the approved payroll.
- Findings: `PayrollValidationIssue` (calculation findings) and `ReconciliationFinding` (OPEN or RESOLVED, raised by a person) exist. Critical findings already block waiver, tie-out and period close (4a/4b). They do not block payment.
- Account numbers on payroll records and payment transactions are sealed (D8). The employee record carries a keyed hash of the number (`accountNumberHash`) that can be compared without reading the number; payroll records and transactions do not carry one.

## 3. Proposed design

### 3.1 The approved fingerprint (5a, 5b)

Stored at approval on the run: `approvedFingerprint` (text), `approvedCount` (whole number), `approvedNetKobo` (whole number of kobo), `approvedFingerprintAt`. Built by one pure function in `src/lib/payroll/payment-fingerprint.ts` (testable without a database): sort the payable lines (net pay above zero) by record id, and for each take record id, employee id, net pay in kobo, and a **keyed hash of the account number and bank name** (never the number itself, so the fingerprint can be stored and shown without exposing bank details). The run fingerprint is a SHA-256 over those lines plus the count and total.

Checked in three places, all refusing with a plain message that says what differs (count, total, or "lines changed"):

1. at **lock** (nothing should have changed between approval and lock);
2. at **batch creation** (the records are re-read and fingerprinted before any batch is written);
3. at **release** (the batches' own totals and counts must equal the approved count and total, so a batch edited in the database cannot be paid).

A payroll that is recalculated returns to Calculated and clears its fingerprint with the approval, so the rule "approve, then change" restarts approval, which is already how the run behaves.

Runs approved before the migration have no fingerprint. They stay payable exactly as today (nothing is back-filled and no history is rewritten); the checks apply to runs approved after the migration. This is the same "prospective only" principle as P4.

### 3.2 Duplicate checks (5c) and the hold (5d)

New pure function `paymentExceptions(lines, existingReferences)` returns exceptions of two severities:

- **CRITICAL (hold):** the same employee on two payable lines; the same account number under two *different* employees (compared by keyed hash); a payment reference that already exists in another batch; a payable line with no usable bank details (today the bank file lists these people; this makes it a hold on the batch rather than only a file warning, see Q3); a batch whose count or total differs from the approved fingerprint.
- **WARNING (shown, no hold):** the same account number on two lines of the *same* person's history, a very large net pay against that person's last three payrolls (reuse of the existing variance logic is a candidate; I would not build a new rule without your word, see Q4).

Exceptions are written as rows (see 4) so each has a status and a resolver. A CRITICAL exception puts a **payment hold** on the run: `createPaymentBatches` and `markBatchPaid` refuse while any is OPEN. Resolving needs a written reason and a person who is not the one who prepared or released that run. A resolution is an append, never an edit, and is audited with the exception's id and category (not employee values).

### 3.3 Per-transaction outcomes (5e)

- `PaymentTransaction.status` gains **REJECTED** (a check constraint, not a change to the existing enum type, as in earlier migrations). PENDING means outstanding.
- New function `recordPaymentOutcome(ctx, transactionId, outcome, evidence)` where outcome is PAID, FAILED or REJECTED. Evidence is the bank statement line or a manual reference with a written reason. It appends to a new **outcome history** table, so every change of outcome is kept (who, when, evidence, reason).
- `markBatchPaid` is kept for the whole-batch case, but it now records one PAID outcome per transaction with the evidence "batch released", and it is refused while a hold is open. A batch is PAID only when every transaction is PAID. A batch with any FAILED or REJECTED line is **PARTIALLY_PAID** in the derived state and cannot move the run to PAID.
- Retrying a failed payment makes a new transaction in a new batch for that employee only (the original stays FAILED), after the hold and fingerprint checks. This keeps one row per attempt.
- `reconcileBatch` can read an optional `status` column in the statement (PAID, FAILED, REJECTED) and records outcomes through the same function (D7). It stays the way to compare the statement with the batch; its comparison is moved to whole kobo as part of this change if you agree (Q5).

### 3.4 Who may do what

Hold resolution and outcome recording need `payment.manage`. Resolving a hold additionally refuses the run's preparer and releaser. Recording a REJECTED or FAILED outcome by hand (not from a statement) needs a written reason and is flagged in the owner's controls report. `SUPER_ADMIN` has no `payment.manage` since P2, so platform staff cannot do any of it.

## 4. The one migration (needs your separate "go"; nothing applied)

Reversible (`down.sql`), additive, no existing row rewritten:

- `PayrollRun`: four new nullable columns (`approvedFingerprint`, `approvedCount`, `approvedNetKobo`, `approvedFingerprintAt`).
- New `PaymentException` (run, category, severity, status OPEN or RESOLVED, a stable key so the same problem is not raised twice, detail with ids only, raised at, resolved by, resolved at, resolution) with checks and an append-only history trigger for resolutions.
- New `PaymentOutcomeEvent` (transaction, outcome, evidence reference, reason, by, at), **append-only** by trigger, like `RunStatusEvent`.
- `PaymentTransaction.status`: extend the allowed values with REJECTED by a check constraint (the column is the existing enum, so the exact method is settled during the build and rehearsed; if the enum must change, it is an `ADD VALUE`, which cannot be undone in Postgres, and I will say so before I touch it).
- Rehearsal on a copy of the dev database: up, down, up, row counts identical, as for P3 and P4.

## 5. Tests first (acceptance test 5 and its neighbours)

`tests/unit/payment-fingerprint.test.ts`: the same payroll gives the same fingerprint regardless of order; any change to count, total, one line or one account changes it; the fingerprint never contains an account number.
`tests/unit/payment-exceptions.test.ts`: each duplicate and missing-detail case, severities, no false alarm for two different people with different accounts.
`tests/integration/payment-integrity.test.ts`: approve then lock unchanged passes; a record changed after approval is refused at lock and at batch creation with a message naming what differs; a duplicate beneficiary puts a hold, batches cannot be made and a batch cannot be marked paid until it is resolved with a reason by someone who is not the preparer or releaser; per-transaction outcomes: one FAILED leaves the batch and run unpaid, retry creates one new transaction only; runs approved before the migration behave exactly as today; every new table is scoped to the company and refused across companies; the append-only tables refuse update and delete; audit entries carry ids and names of fields, not values.
I will also switch each new check off by hand once and confirm a test fails, as I did for P4.

## 6. Explain-back (draft for the build)

At approval the system takes a photograph of what is going to be paid: how many people, the total, and a sealed fingerprint of each person's amount and account. Before the payroll is locked, before batches are made and before a batch is released, it takes the photograph again. If the two differ, nothing is paid and the message says what moved. It also looks for the same person twice, one account under two people, and repeated references; any of those puts a hold on the run until a colleague, not the preparer or the person releasing, writes why it is fine. Finally, each person's payment has its own result. A batch where one transfer failed stays open instead of showing as paid.
*Worked example.* July is approved with 40 people and a total of 12,400,000.00. After approval someone changes one person's account in the payroll record. At batch creation the fingerprint differs; the message says "the lines changed"; no batch is written. In another run two employees share account 0123456789 under different names: the run is held; the Finance lead writes "twin sisters, joint account confirmed by HR letter", releases the hold, and the resolution is recorded with their name.

## 7. Your decisions (2026-12-13: "go with your recommendations")

- **Q1:** a duplicate account number across two employees (same bank) is a hold. **Q2:** anyone with `payment.manage` who did not prepare or submit the payroll and did not release one of its batches may release a hold. **Q3:** a line with no usable bank details (no account number, not 10 digits, no bank name) holds the batches; the bank file itself is unchanged. **Q4:** variance warnings are not repeated in the payment step. **Q5:** statement matching is moved to whole kobo. **D7:** outcome evidence is the bank statement upload with an optional status column, or a manual mark with a written reason by someone other than the person who released that batch.

### Where the build differs from the plan above (said plainly)

- **A repeated payment reference is refused, not held.** References only exist once an outcome is recorded, after batches are made, so the check sits there: the outcome is refused with "already used". No exception row is made for it.
- **The holds apply to every payroll,** including one approved before the migration; only the fingerprint checks (lock, batches, release) are skipped for a payroll with no fingerprint.
- **A batch with a failed or rejected payment shows as Failed** (needs attention) in the existing payment state, not "Partly paid"; that is how the existing state already treats any failed batch.
- **Only critical exceptions exist.** The WARNING severity is allowed by the table but nothing raises one (Q4).
- **Releasing a batch** (`markBatchPaid`) now pays what is still outstanding in it and leaves a failed or rejected line alone; it refuses when nothing is outstanding.
- **Tie-out and payment state** count only the payments that stand (a failed payment that was retried is replaced by the new one); this touches `payroll-tie-out.ts`, a critical file, by about ten lines.
- **The status type** gained the value REJECTED (a value cannot be removed from a Postgres type, so the down script rebuilds the type and refuses while any payment is REJECTED).
- **Still open:** a REJECTED payment cannot be tried again until its bank details are corrected through the payroll, and that correction path is not part of P5. A payroll with a rejected payment therefore stays Locked until that is designed. Please say if you want it next.
- **Order with the D8 back-fill:** the keyed hash used in the fingerprint is the company's existing account-number hash key; nothing needs sealing first.

## 8. Not doing in P5 (listed, not built)

Two-stage reconciliation (P6, uses the pre-payment stage that needs the generated file to agree with the fingerprint, so P5's function is reused there); waiver evidence and escalation (P7); switching existing companies on (P8); statutory remittance payments (their `PaymentStatus` is separate); any change to what a payslip shows or to how pay is calculated.

## 9. Findings and suggestions (not in scope)

- **F1.** `reconcileBatch` compares money as decimal numbers (see Q5).
- **F2.** `markBatchPaid` invents the bank reference; once outcomes carry evidence, the invented reference should disappear (included in 3.3).
- **F3.** `PaymentFileExport` rows are not tied to a fingerprint of the approved payroll; P6's pre-payment stage can compare the two.

## 10. Risks

Existing payroll runs and tests treat a batch as paid in one step; the change to `markBatchPaid` touches many tests, so they will be adapted without weakening any assertion. Runs approved before the migration carry no fingerprint and are not covered by the new checks until their next approval cycle.
