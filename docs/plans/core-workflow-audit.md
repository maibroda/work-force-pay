# Core workflow audit: employee to profitability (2026-12-03)

Audit of the seven critical modules against the brief "Core Workflow Completeness Audit". It is based on reading the code (services, schema, pages, tests) on `main` at commit 3a72e43 and on running a new end-to-end test. **Nothing in this audit changes pay, a record or a migration.** The one thing added is a test (`tests/integration/core-workflow-chain.test.ts`).

## 1. Executive summary

- **The chain works end to end today.** The new test registers an employee with a statutory profile, creates a client, contract, rate and site, deploys the employee on a day shift, records 31 days of attendance, runs payroll (approved by someone other than the preparer, then locked), generates the client invoice from the contract's rate, takes a partial payment, and reads the outstanding balance in the invoice, the client statement and the ageing. Contract profitability then reconciles to the invoice and to the payroll allocation. It passes (3 tests green; 7 `it.todo` entries for the gaps below).
- **The stack is not what a generic brief assumes**: Next.js 15 (app router, server actions), Prisma 6 on PostgreSQL, vitest. 299 models, 153 services, 320 pages, 214 integration test files including the new one (counted on 2026-12-03). Most of what the brief asks for already exists; the audit therefore looks for real gaps, not missing modules.
- **Modules 1, 4, 5 and 6 are in good shape.** Module 7 is partly there (per payroll run). **Modules 2 and 3 have the real gaps**: there is no attendance verify-and-approve step before attendance feeds payroll, a correction overwrites the record, there is no shift or roster entity (a shift is DAY, NIGHT or FULL), and no clock-in/out on the daily register.
- **Every gap that matters touches pay inputs or needs a migration**, so under the project rules each one needs your "go" and, where it is a business rule, your decision (section 5). I have not built any of them.

## 2. Status matrix (seven modules)

FULL = works end to end (code and test evidence). PARTIAL = exists but incomplete. MISSING = not built. VERIFY = evidence not enough to confirm.

| Module | Status | Evidence in one line |
|---|---|---|
| 1. Employee master data and core HR | **FULL**, one decision pending | Unique employee number per company; suspected duplicates flagged; statuses Active, Inactive, Suspended, On leave, Terminated, Resigned, Exited; reporting manager, department, bank, TIN, pension PIN and administrator (must be on the company's list), NHF choice, state of residence; documents, change requests, audit trail; bank fields hidden by role. **Field-level encryption of bank, TIN and PIN is a proposal awaiting four decisions** (`docs/field-encryption-plan.md`): today they are plain text in the database. |
| 2. Attendance capture | **PARTIAL** | Daily record per employee and day (unique), manual entry, CSV import, monthly entry, supervisor entry (mobile supervisor page), leave and overtime feed it, location-mismatch flag with resolution, period lock. **Missing:** verify-and-approve step, original record kept on correction, clock-in/out and scheduled hours on the daily register (clock times exist only for hourly time entries), kiosk capture. |
| 3. Shift scheduling and deployment | **PARTIAL** | Deployment to client, contract and site with history, supervisor per site, approved strength with over-deployment warning, staff movements (transfer, relief, replacement, shift change) with approval, inactive and exited employees refused. **Missing:** shift as a record (times, pattern), roster generation and editing ahead of time (the roster page is a read-only grid of what was recorded), availability, leave-conflict check at deployment, insufficient-staffing warning against a roster. |
| 4. Payroll and statutory | **FULL**, adviser verification standing | Monthly and supplementary payroll, effective-dated statutory settings with verification, maker-checker approval, lock, payslips, register, bank file, remittance schedules, loans, overtime, arrears, deductions, audit trail, golden-dataset tests. The Nigerian rule values still need the mandatory legal review (standing item), not a code change. |
| 5. Client contracts and invoicing | **FULL**, one design question | Clients, contracts, contract rates by category, billing rules (direct and indirect charge, VAT and withholding bases), proforma, draft-submit-approve invoice lifecycle, numbering, credit and debit notes, cancellation, one invoice per client per payroll run. Revenue comes from the contract rate and the days (not from payroll cost). **Question:** an invoice can only be made from a locked payroll run (section 5, D7). |
| 6. Accounts receivable | **FULL** | Receipts allocated to one or many invoices, partial and multiple payments, unallocated receipts held as advances, reversal of allocation, refunds with approval, over-allocation refused, statement of account, ageing buckets, bank reconciliation. A monthly collections report is **VERIFY** (not found by name). |
| 7. Contract costing and profitability | **PARTIAL** | Per payroll run and contract: revenue, cost, employer pension and other employer costs, gross contribution and margin, back-office allocation and net contribution; client profitability; cost-centre P&L; location analytics; variance. **Missing:** filter by month, year and site; trend across months; unprofitable-contract flag; invoiced vs recognised revenue vs cash collected as separate figures. |

## 3. Gap analysis

| # | Module | Gap | Business impact | Recommended implementation | Priority | Test |
|---|---|---|---|---|---|---|
| G1 | 2 | No verify-and-approve step: every recorded row feeds payroll (an unresolved location mismatch raises a payroll finding, nothing else) | Pay can be calculated on attendance nobody confirmed | A status on the register row (recorded, verified, approved), a checker who is not the recorder, and a payroll rule on what happens to rows not yet approved (needs D1). One migration | **High** | Unapproved row excluded or flagged per D1; maker-checker; audit |
| G2 | 2 | A correction overwrites the row; the audit entry keeps only the old status and site | Original hours, shift and remarks are lost; weak evidence in a dispute | Append-only revision table written on every change (who, when, why, old and new values). One migration | **High** | Original recoverable; reason required; who recorded |
| G3 | 3 | Shift is DAY, NIGHT or FULL only; no roster generated ahead; no availability | Cannot plan cover or detect gaps before the day | Shift definition (name, start, end), pattern, roster entries per site and day, generation for a week or month, reassignment. New tables, own phase | Medium | Overlap refused; staffing gap flagged; roster vs attendance |
| G4 | 3 | No check for approved leave when deploying or rostering | A person on leave can be planned to work | Warn (or block, D5) at deployment and roster entry. No migration | Medium | Conflict flagged |
| G5 | 2 | No clock-in/out or scheduled hours on the daily register; hours default to 12 for a present day | Late and early departure cannot be measured; hours are assumed | Optional times and scheduled hours on the row; capture by mobile or shared device (privacy decision D4) | Medium | Late/early computed; scheduled vs actual |
| G6 | 7 | Profitability is one payroll run at a time | No month, year, site filter; no trend; no unprofitable list | Read-only report over finished runs with the filters and a margin threshold you set. Probably no migration | **High** | Reconciles to the run reports; filters |
| G7 | 7 | Invoiced, recognised and collected revenue are not separate | Margin and cash can be confused | Show the three side by side once D6 defines recognised revenue | Medium | Three figures reconcile to invoices and receipts |
| G8 | 1 | Bank, TIN and pension PIN stored as plain text | A database dump exposes them | The existing encryption proposal (needs its four decisions) | Medium | Round trip; key loss behaviour |
| G9 | 3 | A same-day replacement deletes the earlier deployment row ("never took effect") | Small gap in deployment history | Keep it as an ended record instead of deleting | Low | History shows it |
| G10 | 6 | Monthly collections report not found by name | Collections follow-up is manual | Verify, then add if missing | Low | Totals reconcile to receipts |

## 4. What was added in this audit

- `tests/integration/core-workflow-chain.test.ts`: the 12-step scenario of the brief (steps 7, "verify and approve the attendance", has no application step yet, see G1) plus role refusals, duplicate refusal (attendance, invoice), over-allocation refusal, exited-employee refusal, location-mismatch flagging and audit entries. Three tests pass; seven `it.todo` entries name G1 to G7 so they are not forgotten and no missing behaviour is pinned. March and April 2085 are used because no other test file mentions that year (the demo company is shared and a payroll month can be used by one file only; the first version used 2043, which the hourly-leave-percent test also uses, and failed in CI). All data invented.
- This document. No source file, schema or migration changed.

## 5. Decisions I need from you (nothing is assumed)

- **D1. Attendance approval.** Who verifies (supervisor, operations, the client's representative)? Must the approver be a different person from the recorder? Do unapproved days **block** payroll, **count anyway with a finding**, or **count as absent**? This changes what payroll is calculated on.
- **D2. Corrections.** Confirm the original record is kept in a revision history and a reason is mandatory.
- **D3. Shifts and rosters.** Do you want the full build (shift definitions, patterns, roster generation, availability)? It is a phase of its own and needs new tables.
- **D4. Clock times and devices.** Mobile (with location?) and shared-device capture raise a privacy question (a lawyer's view on location data) before any build.
- **D5. Leave conflict.** Warn or block when someone on approved leave is deployed or rostered?
- **D6. Recognised revenue.** The brief separates invoiced, recognised and collected revenue. What is "recognised" for a guarding contract: the days worked in the month, or the invoice date? Which costs count as "other included direct costs"? (Uniform and kits, ITF, NSITF, insurance and the back-office percentage already appear as separate lines.)
- **D7. Billing without a locked payroll.** Today an invoice needs a locked payroll run. Is that the rule you want, or should billing be possible from approved attendance and deployment before payroll is locked?
- **D8. Field encryption.** The four decisions in `docs/field-encryption-plan.md` are still open.

## 6. Proposed order (each its own pull request, tests first, your "go" before each)

1. G6 read-only profitability by month, site and trend (no migration, no pay change). Needs D6 only for the "recognised" column; can start with invoiced and collected.
2. G1 and G2 together: attendance verification and revision history (one migration, touches the payroll input, needs D1 and D2).
3. G4 leave conflict (needs D5, no migration).
4. G3 shifts and rosters (D3, new tables).
5. G5 clock times and capture (D4).
6. G8 encryption (D8), G9 and G10 small items.

**Update 2026-12-04:** G6 is built and merged in #300 (see the release notes): profitability by month, by site and trend with an unprofitable flag, read only, no migration. The invoiced, recognised and collected split (G7) is not part of it and still waits for D6.

**Update 2026-12-08:** D6 is answered (2026-12-04) and G7 is built on the branch `d6-recognised-revenue`: Analytics, Profitability, "Recognised, invoiced and collected", by client and month, read only, no migration. An agreed deduction for an uncovered post is not stored anywhere yet, so it is not in the figures.

**Update 2026-12-08 (D7 slice 2):** the attendance-period lock is built on the branch `d7-attendance-lock` (one migration, `20270201090000_attendance_period_lock`): per client and month, locked by an approver who did not record or correct the days, finished months only, nothing waiting; it blocks every write that could change what a client is billed (new days, corrections, approval changes, leave) and unlocking needs a reason. Switch OFF by default; live locks stay in force when it is off. Slice 3 (invoice from locked attendance) is next and waits for the founder's go.

**Update 2026-12-18 (D7 slice 3 and the E3 invoices):** D7 is complete. An invoice no longer has to come from a locked payroll run: E3a (#388, schema), E3c (#391, manual invoice) and E3b (#393, #395, #398, invoice from locked attendance, per contract set to be invoiced from attendance) are merged, and the two pending migrations were applied to the development database on 2026-12-18 after a verified backup. D8 and the other gaps are unchanged by this.

## 7. End-to-end workflow, as it runs today

Register employee (`createEmployee`; Employees) -> contract, rate and site (`createContract`, `addContractRate`, `createBeat`; Clients and Contracts) -> deploy (`deployEmployee`; Operations > Deployments) -> record attendance (`recordAttendance`; Operations > Attendance, supervisor page) -> payroll (`createPeriod`, `runPayroll`, `submitForApproval`, `approveRun` by someone else, `lockRun`; Payroll) -> invoice (`proformaForRun`, `generateInvoices`, submit and approve when approval is switched on; Finance > Invoices) -> receipt (`recordClientReceipt`; Finance > Receipts) -> statement and ageing (`clientStatement`, `receivablesAgeing`; Finance > Statements) -> profitability (`contractProfitability`; Analytics > Contract profitability).

## 8. Configuration and deployment

No new configuration, environment variable, migration or dependency. The test needs the seeded test database (the normal test run).

## 9. Limitations of this audit

- Not run: the full test suite and the end-to-end browser tests (only the new file was run); the new test is an addition and does not change any existing test.
- Classification is from code and test reading plus the chain test; I did not click through every screen. Items marked VERIFY need a closer look.
- The Nigerian statutory values were not reviewed here (standing legal review).
