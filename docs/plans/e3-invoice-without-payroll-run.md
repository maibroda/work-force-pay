# E3: invoices without a payroll run (plan only, 2026-12-17)

**Status (2026-12-17): E3a (schema only) is BUILT on branch `e3-plan` and rehearsed on a restored copy; the migration is NOT applied to the development database and waits for your separate go. E3c (manual) and E3b (attendance) are not started.** Your "go with your recommendation" was taken as my recommended answers to questions 2 to 5 (free-text lines, same approval as payroll invoices, invoice date typed with an open accounting period, order E3a then manual then attendance) and as the go to WRITE and rehearse the migration, not to apply it. Question 1 (the attendance amount) is still open and blocks E3b only. This is the "own plan and go" that `docs/plans/phase-e-invoicing.md` promised for E3. It also covers what the earlier audits called "D7 slice 3". Any migration needs your separate "go", a fresh verified backup, and applies to the development database only.

## 1. The task in my own words
Today a client invoice can only be made from a **locked payroll run**. You want to be able to invoice a client without one: for work already done and recorded (attendance), and for charges that never go through payroll (a management or recruitment fee, equipment, training). The invoice must still go through the same steps as today (draft, submitted, approved by someone else, issued, posted to the ledger with VAT and withholding tax from the same rules).

Requirement references: fix plan Fix 3 / phase E (approved), core workflow audit D7 ("billing without a locked payroll"), five-journeys scorecard "Generate invoice: PARTIAL, only from a locked payroll run".

## 2. What exists today (read from the code, not assumed)
- `ClientInvoice` has `runId` and `periodId` as **required** columns, and `@@unique([clientId, runId])` (one invoice per client per run). The development database has **0 invoices**, so no existing invoice is at risk.
- `generateInvoices` refuses if any invoice exists for the run, then plans with `planInvoices`, which takes its amounts from the run's pay records (`payrollByContractAndCategory`: what each contract bills per category, from the payroll allocations). **A run is where the billable amount comes from today.** Without a run there is no amount until we say where it comes from (section 4, question 1).
- The invoice date is the payroll period's end date; the due date is that plus the default payment terms. The ledger posting date is the invoice date (not the period end), so posting does not depend on the run. A closed accounting period already refuses the posting with a clear message (and the readiness panel from E2 already reports it).
- VAT and withholding tax come from the contract's billing rule and the tax rates in force on the invoice date (`resolveBilling`, `resolveTax`). Those take a contract and a date, not a run, so a no-run invoice can use them unchanged.
- Almost everything that reads invoices already works from **invoice date and status** (revenue split, productivity, HR metrics, period close, receipts, ledger integrity, credit and debit notes). The only readers that use the run or period directly: the Invoices list (shows the period name), the invoice page (shows "Generated from payroll run #n for <period>"), `billing.ts` list and detail queries, the duplicate-run check in Generate, and the "discard" audit entry (records the run id).
- `Contract.invoiceBasis` already exists (`PAYROLL_LOCKED` or `ATTENDANCE_LOCKED`; only the first is usable). `AttendancePeriodLock` (per client and month, locked by an approver who did not record the days) already exists and is applied to the dev database. Both came from D7 slices 1 and 2.
- `Contract.billingMethod` (per head monthly, lump sum monthly, per shift) is **stored but not used in any calculation I can find**. How a fixed-rate contract turns into an amount is therefore not defined in code. That is a business rule, so I stop and ask (question 1).

## 3. The proposed shape (one migration, small)
Recommended: **keep one invoice table and make the run optional**, rather than a second table (a second table would need every list, receipt, credit note and ledger link to know about both).

Changes to `ClientInvoice` only:
1. `runId` and `periodId` become **nullable**.
2. New column `source` (`PAYROLL_RUN` | `ATTENDANCE` | `MANUAL`), default `PAYROLL_RUN`, so every existing and every future payroll invoice is unchanged.
3. New nullable column `billingMonth` (first day of the month billed; used by the attendance source and shown for manual invoices when you choose one).
4. A database rule (CHECK): when `source` is `PAYROLL_RUN`, `runId` and `periodId` must be present. A payroll invoice can therefore never lose its run.
5. `@@unique([clientId, runId])` stays as it is (the database treats missing run ids as different, so manual invoices do not collide). For the attendance source a **partial unique index** on (organisation, client, billing month) where `source = 'ATTENDANCE'` and the invoice is not cancelled, so the same month cannot be billed twice from attendance. (It is per client, not per contract: an invoice has no contract column of its own, and like a payroll invoice it carries all of a client's contracts as lines.)

Money and tax: line amount = quantity times rate in whole kobo through `src/lib/money-exact.ts` (round half up, once, at the line). Tax goes through the same `resolveBilling` and `resolveTax` at the invoice date and the same `recordInvoiceTax` and `postArInvoice`. **No calculation, tax rule or ledger posting is changed.**

Migration safety (to be done only on your separate go): up is `ALTER ... DROP NOT NULL`, `ADD COLUMN ... DEFAULT` and the CHECK and index; it does not rewrite or delete any row. The down script restores NOT NULL and drops the new items, and **refuses to run if any invoice without a run exists** (so it can only roll back before the feature is used, and says why). Rehearsal: restore the latest backup into a scratch database, apply up, run the full suite there, apply down, apply up again. Backup first (a new recovery point, plaintext and encrypted, checksum verified; RP1 to RP11 untouched).

## 4. Questions for you (these change what I build)
1. **Where does the amount come from for an attendance invoice?** Options: (a) contract rate by category times the approved days in the locked attendance month (the same figure payroll would bill); (b) the contract's fixed monthly sum, with a deduction rule for missed days; (c) a typed amount the invoicing person confirms against the locked days. I recommend (a) because it reuses the rate card and cannot disagree with payroll, and say plainly I need your rule for lump-sum and per-shift contracts before building them. Until answered I would build only the contracts billed per head.
2. **Manual invoices: which lines are allowed?** Proposed: a client (and optionally a contract, which supplies the VAT and withholding rule), a billing month if relevant, and free lines (description, quantity, rate) with an optional category. A reason is required. Nothing is posted until approved by someone else. Say if you want only a fixed list of charge types instead of free text.
3. **Same approval as payroll invoices?** Proposed: yes. Same switch (`invoiceApprovalRequired`), drafts under provisional numbers, a different person with `invoice.approve`, issue posts. A manual invoice above an amount you name could need a second approver; I do not propose a limit unless you give a figure.
4. **Invoice date:** payroll invoices use the period end. For no-run invoices I propose the invoice date is typed (default: today, or the month end for an attendance invoice), and the accounting period for that date must be open, as for any posting.
5. **Order.** Recommended: (E3a) the migration with nothing creatable yet, then (E3c) manual invoices, then (E3b) attendance invoices once question 1 is answered, then bulk later. Or attendance first. Say which.

## 5. Slices (each its own PR; tests first; each stops for your approval)
- **E3a, schema (migration, own go).** Make the run optional with the CHECK and index; update the readers listed in section 2 to cope with a missing run (list shows the billing month or "Not from a payroll"; invoice page says where it came from); the discard audit records "no run". **No way to create a no-run invoice yet.** Proof: the 11 existing invoice, tax, ledger and period test files and the golden datasets unchanged; a test that a payroll invoice cannot be saved without its run (the CHECK); migration rehearsed up, down, up on a restored copy.
- **E3c, manual invoice.** New action `createManualInvoice` (permission `payment.manage`), the new page, readiness and Problems unchanged (they list payroll runs). Tests first: exact kobo (for example 3 x 33,333.33 is 99,999.99 and the VAT and withholding follow the contract's rule), the draft is not in the ledger until approved, the maker cannot approve, closed period refused with the engine's own wording, other company's client is "not found", someone without `payment.manage` is refused, audit row written, nothing written when refused.
- **E3b, attendance invoice (D7 slice 3).** Only for contracts set to `ATTENDANCE_LOCKED`, only for a month with a live `AttendancePeriodLock`, one per contract and month. Amounts per your answer to question 1. Tests: unlocked month refused; released lock refused; double billing refused; an invoice made from attendance equals what payroll would have billed for the same days (worked example with invented figures).
- **Later:** bulk (many clients at once).

## 6. Security and data protection
- Server-side permission on every action; every query scoped to the organisation; cross-organisation test for each new action.
- No personal data on a manual invoice beyond the client and contract. No bank or ID fields.
- Audit rows carry ids and field names (and the totals the existing Generate already logs), never free text from the line descriptions.
- Production: nothing. All migrations are for the development database only, on your separate approval.

## 7. Risks and things I will not do
- A financial table changes shape. The CHECK and the unchanged unique rule are the guard; the down script is conservative on purpose.
- Credit and debit notes, receipts and the ledger read invoices by id, date and status. I will prove that with the existing tests plus new ones that run a no-run invoice through receipt, credit note and the ledger integrity check.
- I will not guess a billing rule for lump-sum or per-shift contracts (question 1).
- Not in this plan: the Approve and Issue split for invoices, a client portal copy, PDF layout changes.

## 8. Explain-back (planned, worked example with invented figures)
Today the invoice for the Acme contract in October exists only because the October payroll was locked: the payroll said 30 guards worked, the contract rate is 150,000.00 each, so the invoice is 4,500,000.00 plus VAT. After E3, if the contract is set to bill from attendance, and Finance has locked October's attendance for Acme, the same invoice can be made from the locked days without waiting for payroll, and it still needs a second person to approve it before it reaches the ledger. For a one-off charge, for example a recruitment fee of 3 x 33,333.33 = 99,999.99, the invoicing person types the lines, the contract's rule adds the VAT and withholding, and again a second person approves before anything is posted.

## Built (2026-12-17): E3a, and where it differs from the plan above
1. **The posted-invoice protection trigger had to change.** It lists the protected columns by name, so `source` and `billingMonth` would have been editable after posting (and editing the month would move an invoice in or out of its attendance-month slot). The migration extends the same function with those two columns and nothing else; the down script restores the original text. A test proves a posted invoice cannot be re-labelled or moved, by SQL, and that a draft still can.
2. **Foreign keys stay RESTRICT.** Making the relation optional would have made Prisma want `ON DELETE SET NULL`, which would let a payroll run's deletion blank its invoices. The schema now says `onDelete: Restrict`, matching the database; the schema diff is empty.
3. **Uniqueness is per client and month** (see section 3), not per contract.
4. **Two small pure functions** (`src/lib/invoice-origin.ts`) say where an invoice came from; the list, the invoice page and nothing else use them. The discard audit entry now records the source and "no run".
5. **Rehearsal (on a restored copy of recovery point RP11, 10 generated invoices):** up, down, up: invoice rows byte-identical (same checksum) each time; down removed every new column, type, rule and index and restored the old trigger; down refused with "Cannot roll back invoice_source: invoices without a payroll run exist. Nothing was changed." once one existed. The development database is unchanged (525 audit rows, 0 invoices, migration not applied).
6. **To apply to the development database (your separate go):** a fresh verified backup (RP12, plaintext and encrypted), then `prisma migrate deploy` on the dev database only. Nothing in production.

## Built (2026-12-17): E3c, the manual invoice
1. **One service function, `createManualInvoice`** (billing service), reached from "New manual invoice" on Billing & receivables (`/finance/invoices/new`, right: payment.manage). It reuses the existing pieces and adds no second implementation: the contract's billing rule (`resolveBilling`), the tax engine (`resolveTax`), `splitCharge`/`taxableOf`, tax recording and ledger posting, numbering, and the approve/reject/discard steps.
2. **One small pure move in `planInvoices`:** the two tax-grouping functions that were inline are now module-level (`taxGroupsOf`, `effectivePct`) so the payroll and the manual invoice share them. Same code, same results; the existing billing and lifecycle tests pass unchanged.
3. **Money:** a line is quantity x rate in whole kobo (integers), so there is no rounding on a line; a rate with fractions of a kobo is refused. The split, the VAT and the total use the same helpers as a payroll invoice.
4. **Maker and approver:** `generatedByUserId` is recorded, so the creator cannot approve even if someone else submitted it. A first version of the tests did not prove this (a break of it escaped); a test where one person creates and another submits now does.
5. **Lines carry the category "Manual"**, the contract and the billing rule used. Quantity is stored in the existing headcount column (the invoice shows it under "Quantity").
6. **Decisions taken on your "go with your recommendation" (E3 Q2 to Q5):** free-text lines; the same approval as a payroll invoice; the invoice date is typed and its accounting period must be open to post; the billing month is typed and shown. Not built: editing a draft in place, a contract-status check (an ended contract can still be billed), a cap on duplicates.
7. **Needs from you before it works on the development database:** the E3a migration (a fresh verified backup, RP12, then `prisma migrate deploy` on the development database only).
