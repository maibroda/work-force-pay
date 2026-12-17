# Phase E: invoicing readiness and the performer statement (plan, 2026-12-17)

**Status (2026-12-17): E1 and E2 BUILT on branch `phase-e-readiness` (no migration), your "go with your recommendation" taken as: build E2 then E1 on the defaults in the plan (statement open to anyone with `payroll.view`, columns as proposed, no client-portal copy, Approve/Issue not split). E3 is NOT started; it needs a migration and its own plan and go.**

## A correction first
My own earlier list said the next item was "client invoice Approve and Issue steps (phase E)". That was wrong. Approve and Issue for client invoices already exist and are rated FULL on the five-journeys scorecard: a preparer generates a draft, submits it, a **different** person with `invoice.approve` approves it (`approveInvoice`), which numbers it, writes its tax records, posts it to the ledger and makes it ISSUED; "mark as sent" is a later, recorded step (`markInvoiceSent`). The only open question there is whether you want Approve and Issue as two separate steps; the scorecard says "ask if you want them separate", and I have not changed it.

Phase E, as you approved it in the fix-plan reconciliation (Fix 3, Prompt 6), is three different things:
1. an **invoice readiness panel**,
2. the **Personnel Earnings and Payment Statement** (per person, per contract, per period, from the calculated pay record, marked CALCULATED, NOT APPROVED until the payroll is approved),
3. **invoices that do not need a payroll run** (today `ClientInvoice.runId` is required, so there is no invoice without a locked payroll).

## What I found (read from the code)
- `generateInvoices` needs `payment.manage`, refuses if invoices already exist for the run, and works only from a locked-or-later run. `unbilledRuns` lists those runs. `payrollByContractAndCategory` gives revenue per contract (only rows with revenue above 0 are billable); `planInvoices` refuses "No billable client charges".
- `PayrollAllocation` already holds, per person per contract per site: days, gross, overtime, employer pension, client billing, management share, the employer add-on costs and net. So a statement needs **no new data**.
- `postArInvoice` refuses with a clear message when the accounting period is closed, and `defaultsOn` returns an error text when VAT or withholding rates cannot be resolved. Today those refusals appear only when someone presses Generate or Approve.
- The Problems page (merged as #383) shows one line "locked payrolls have no invoices yet". It counts every locked payroll with no invoices, including one with nothing billable. That is a known gap from that build, and E2 closes it.
- `ClientInvoice` has `@@unique([clientId, runId])` and `runId`/`periodId` are required columns. Invoice without payroll therefore changes the shape of a financial table.

## Proposed slices (each its own PR, tests first)
### E1. Personnel Earnings and Payment Statement (read-only, no migration)
- A report page under Reports (name proposed: "Personnel earnings statement"), for a chosen payroll run and contract: one row per person with days, gross earnings, overtime and net amount from `PayrollAllocation`, with a total per contract and per run.
- A banner on the page and on every export: **"CALCULATED, NOT APPROVED"** while the run is before APPROVED; **"APPROVED"** with the approval date after. It never says "paid" (the bureau records, it never moves money).
- Permission `payroll.view` (as the other payroll reports); CSV export through the existing `toCsv`, which already neutralises spreadsheet formulas. Company-scoped. A person's name and staff number appear (a payroll document), **no bank account, no tax or ID number, no employer cost or client billing** on this statement.
- Nothing is written; no audit row except the export if the existing export convention audits it (I will follow it).

### E2. Invoice readiness panel (read-only, no migration)
- On the Invoices page and as a refinement of the Problems "Blocks invoicing" line: for each locked-or-later payroll with no invoices, per client, say **ready** or the specific reasons it is not: nothing billable (revenue 0), VAT or withholding rate not resolvable, accounting period closed for the run's period end date, a draft already waiting for submission or approval. Each reason links to where it is fixed.
- It re-uses the same functions Generate and Approve use (`defaultsOn`, the period check, `planInvoices`' billable test), so the panel cannot disagree with what Generate would do. I have read `planInvoices`' billable test and `defaultsOn` and `postArInvoice`'s refusal; before building I will read the rest of `generateInvoices` and list every refusal it can raise, and the panel will cover only reasons I can derive without writing anything. A reason I cannot derive read-only stays out and is listed as not covered.
- Visible to `payment.manage` (the people who can generate). No names, amounts only as counts or per-client totals already shown on the Invoices page.

### E3. Invoice without a payroll run (MIGRATION, its own go)
**Not planned in detail here.** It makes `runId` and `periodId` optional on `ClientInvoice` (or adds an invoice-source record) and has consequences for the ledger posting date (today the end of the payroll period), the uniqueness rule, the tax basis snapshot and the Problems and unbilled lists. It is a financial-table change on a posted-invoice flow. If you want it, I will write a separate plan with a migration impact report, a down script and a rehearsal on a restored backup, and apply nothing without your separate go and a fresh backup.

## Tests first (E1 and E2)
1. E1: rows equal the allocation sums for the run and contract (a worked example with invented figures); totals equal the sum of rows; the banner says NOT APPROVED before APPROVED and APPROVED after; another company's run is "not found"; a person without `payroll.view` is refused; the CSV has no bank or ID number and neutralises a name that starts with `=`; nothing is written (counts unchanged).
2. E2: each reason appears only when its condition is true and disappears when fixed (nothing billable, rate not resolvable, closed accounting period, draft waiting); "ready" when none; a non-manager sees none of it; tenant isolation; read-only.
3. Break checks on each rule, as for the Problems page.
4. Existing invoice, billing, tax and ledger tests and the golden datasets unchanged (no calculation is touched).

## Explain-back (planned)
After a payroll is locked, the bureau can already print a statement per person per contract from the figures the payroll calculated. It is marked calculated and not approved until Finance approves the payroll, so nobody mistakes a working figure for a final one. Before generating invoices, the Invoices page now says, client by client, whether the invoices would go through and, if not, exactly why and where to fix it. Example (invented): a locked payroll for Contract A shows revenue of 1,200,000.00 and the VAT code is missing, so the panel says "VAT rate cannot be found for 31 Oct 2026: set the tax code" instead of failing when Generate is pressed.

## Risks and things I will not do
- No change to any calculation, invoice number, ledger posting or tax record. No migration in E1 or E2.
- The statement is a **calculated** figure, not a payslip and not a payment instruction.
- E2 will not guess a reason it cannot derive read-only.
- E3 is not started.

## Questions for you
1. **Go for E1 and E2 as described (no migration)?** Recommended order: E2 first (it fixes the Problems line that over-counts), then E1.
2. **Who may see the statement?** Proposed: anyone with `payroll.view` (payroll staff, HR admin, auditor, finance). Should a client's own users see their contract's statement in the portal (without net pay)? Not proposed now; it would be a separate decision about showing client users per-person earnings.
3. **What does the statement show per person?** Proposed: name, staff number, days, gross, overtime, net. Anything else (for example site, or pension and tax columns)? I left employer cost and client billing off on purpose.
4. **Approve and Issue as two invoice steps?** Today approval is the issue. Say so if you want them separated like payroll; that would be a migration and its own plan.
5. **E3 (invoice without payroll):** do you want a plan for it now, or later?


## Built (2026-12-17): what differs from the plan above
1. **E2 has no "a draft is already waiting" reason.** A draft means an invoice already exists for the payroll, so that payroll is not in the unbilled list at all; the draft count is already shown beside the approval setting.
2. **E2 writes nothing that is kept, but it does run the posting check inside a step that is always undone.** The posting engine can create a missing fiscal year or the default chart while it looks, so each check runs in a database transaction that is rolled back every time. A test uses a payroll dated in a year with no fiscal year and proves the counts of fiscal years, periods, accounts, journals, invoices, tax records and audit rows are unchanged.
3. **One small refactor of `gl-posting.ts`:** the invoice's journal is built by one function, used to post and to check. Behaviour is identical (113 existing invoice, tax, ledger and period tests pass).
4. **The Problems page's invoicing line changed meaning**: nothing-to-bill payrolls are no longer counted; ready ones are "worth a look"; refused ones block invoicing with the reason's kind. The "company has clients" test was removed.
5. **E1 is a registered report** (Reports, Payroll, "Personnel earnings statement"), so CSV and Excel export, the audit record of each download, the two-factor check and the download limit are the existing ones. Filter by **client** (the standard filter), not by contract: the contract is a column. Pay not allocated to a contract (head office) is left out.
6. **E1 status wording:** CALCULATED, NOT APPROVED before approval; APPROVED on (date) from approval on (locked, paid, reconciled and archived runs also read APPROVED: the statement never says paid); a replaced run reads REPLACED BY A LATER RUN, NOT FINAL.

## Evidence
- Tests first. Unit and integration tests for both slices; the integration tests assert the readiness reasons equal Generate's own refusal text, the statement figures equal known allocation sums (including kobo-sensitive figures: 33.33 + 66.67 is exactly 100.00), the banner at each run status, tenant isolation, permissions, fixed columns, and "writes nothing".
- Deliberate breaks: 9 on readiness and Problems (8 caught first time; one test was vacuous and was strengthened, then caught) and 11 on the statement (all caught).
- Browser check on a private copy of the dev database (dropped afterwards): both locked payrolls read Ready for 5 clients; with August closed in the copy, the panel showed the posting engine's own closed-period message with a link to Accounting periods, and the Problems page showed one blocked and one ready payroll; the statement for September showed 109 rows with totals equal to the database (gross 9,100,725.02, overtime 11,097.90, net 8,508,262.89, 3,002 days) and CALCULATED, NOT APPROVED; August read APPROVED on 2026-12-10. The only new audit row was the sign-in. The real dev database was unchanged (525 audit rows).
- Lint and type check clean. Full suite: see the PR.
