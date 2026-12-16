# Problems page on Home (plan)

Status: PLAN ONLY, nothing built. Founder's spec (fix plan of 2026-12-15, fix 5/6): "A Problems page on Home that merges the four validation tables, sorted by what blocks payroll or invoicing first."

## What it is
One read-only page, `/problems`, that answers "what is wrong in my company's setup and data that will stop or spoil a payroll or an invoice?". It is **not** "What needs you" (that lists decisions waiting on a person); this lists faults.

It writes nothing, adds no table and needs **no migration**. Every row comes from a check that already exists, so the page can never disagree with the payroll itself.

## What "the four validation tables" means here (please confirm)
The spec does not name them, and the app has no single table of problems. My reading is the four places the app already records or computes a fault:

| # | Source (existing) | What it says | Blocks |
|---|---|---|---|
| 1 | Payroll setup: the four rule books (PAYE, pension, payroll rule, employer cost) for the next payroll date (`payroll-setup.ts`) | A rule book does not cover the date | Calculating a payroll |
| 2 | People check for the earliest open period (`payroll-precheck.ts`, shipped as #376) | Missing or invalid bank details, duplicate bank account, no deployment, work after exit, pending overtime/arrears/deductions | Paying correctly (critical ones) |
| 3 | Open payroll findings on runs not yet approved (`PayrollValidationIssue`) | Critical and warning findings a run raised | Approving the run |
| 4 | Open payroll input issues (`PayrollInputIssue`) and open reconciliation findings (`ReconciliationFinding`) | Something raised against a period or run and not yet resolved | Reconciling and closing |

Not included, on purpose: the bulk-onboarding issue list (it belongs to one upload and already has its own page), the health-check findings (a dated review a person runs and files), launch checks (bureau only).

**Invoicing is thin at first.** The spec says "payroll or invoicing". The invoice-side checks do not exist yet (client billing details, commercial model, share/margin: catalog entries INV-002, INV-003, CON-001 wait for the commercial-terms work). The page will have a "Blocks invoicing" section that today shows only what can be read now: a locked payroll with no invoices generated, and payroll items with no ledger mapping (INV-004). More rows arrive when those checks are built.

## How it is sorted
Four groups, in this order, each sorted by severity then by how many people are affected:
1. **Blocks payroll** (source 1, and critical findings from sources 2 and 3)
2. **Blocks invoicing**
3. **Blocks sign-off** (source 4, and warnings that need an explanation)
4. **Worth a look** (other warnings, information)

Each row: what is wrong in plain words, the catalog reference where there is one (PAY-001 ...), how many people or records, and one button to the screen that fixes it.

## Who sees what
- Needs `payroll.view` (the same permission the People check and the setup card ask for). Rows from a source the person cannot read are left out, never shown greyed.
- Own company only. Names and staff numbers appear only where the source page already shows them to the same person.
- No medical or sickness data is read, so the sickness-privacy rule is not touched.

## Where it lives
- Page `/problems`, linked from a card at the top of the dashboard ("3 problems block the next payroll") and found by Go to search.
- **Default: no new sidebar entry**, so the six-group menu you just approved stays at its pinned seven headings. If you want "Problems" as its own line under Dashboard (as in your menu sketch), it is a three-line change plus the navigation test map.

## Build order (tests first)
1. Pure `src/lib/problems.ts`: the grouping and sorting rules. Unit tests first (order, ties, empty, one source failing).
2. Service `src/server/services/problems.ts`: calls the four existing sources, maps each finding to a row, applies the permission filter. Integration tests first: same findings as the sources, own-company only, read-only (run, record, finding and audit counts unchanged before and after), a person without the permission gets nothing.
3. Page and dashboard card.
4. Break checks (each ordering and filtering rule), lint, type check, full suite, browser check on a private copy of the dev database.

## Risks
- **Slowness.** The People check reads every person in the period; on a big company the page must not time out. Default: compute on page open, one period only, and show "Checked just now" with a refresh button. If it is slow in the browser check, cache for 60 seconds per company.
- **Double counting.** A person with a bad bank account appears in source 2 and, once a run exists, in source 3. Default: show the run's finding and drop the People-check copy for the same person and code.

## Questions for you (defaults taken if you say "go")
1. Is my reading of "the four validation tables" right (setup rule books, People check, run findings, input and reconciliation issues)?
2. Invoicing section thin at first, filled as the commercial-terms and billing-detail checks arrive: acceptable?
3. Dashboard card and Go to search only, no new sidebar entry: acceptable?
