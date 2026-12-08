# Plan: bulk onboarding workbook (one Excel file for a client's clients, sites, quotas, salary structures and guards)

Written 2026-12-08 from the founder's brief and the discovery report of the same day. The founder answered "use your defaults" to the open questions, so the answers below are MY defaults. Anything marked **to confirm** must be confirmed before the phase that depends on it. **Nothing here changes pay, tax or a payroll run.** Phase 1 has no migration; every later phase that needs one waits for the founder's "go".

## 1. What exists (checked in the code)

- `exceljs` 4.4.0 is installed (writes drop-downs, protection, conditional formats; has a streaming reader). `src/lib/sheet-import.ts` reads an .xlsx into CSV text (2 MB, 5,000 rows, 100 columns) and the CSV importers check it; the employee import keeps 1,000 rows and links each employee to an `EmployeeImportBatch`.
- Client, Contract (carries the operative share), ContractRate (category, structure, agreed rate), Beat (the site; `approvedStrength` is one number per site), EmployeeCategory (the grade), Deployment, EmployeePayRate (a personal gross, which needs approval), PensionFundAdministrator, bank codes, the 36 states, effective-dated tax bands and pension rules, loans, client monthly inputs, the audit log and AES-GCM document encryption.
- Client-owned salary structures with role sub-structures per category (2026-11-05 decisions).

## 2. Where the brief and the code differ, and the default taken

| # | Difference | Default (to confirm unless noted) |
|---|---|---|
| 1 | Gross is not a property of a structure (structure = percentage split; pay = agreed rate x operative share, or an approved personal gross) | The structure sheet's gross is the **standard gross for that client and grade**. At posting (phase 3) it becomes each guard's personal gross **as a pending proposal approved by someone else**, through the existing approval path. No change to the payroll engine. **To confirm before phase 3.** |
| 2 | A gross override on a guard needs approval today | Same path: a pending proposal, never a silent override. |
| 3 | Pay frequency is monthly only | The template offers "Monthly" only. Other values are refused. |
| 4 | Pay day, proration and overtime rule are company-wide | The client columns exist but must **equal the company setting**; a different value is an error until an engine change is approved. Proration offers only what the engine has: calendar days and 30 days (the brief's "working days" does not exist). |
| 5 | Opening balances (YTD gross, PAYE, pension) do not exist | Own phase (5) with its own plan and engine tests. The workbook carries the sheet; the import stages it. Nothing is posted to pay until the engine can read it. |
| 6 | Field encryption (D8) is undecided; there is no NIN column | The NIN is validated and kept only in the staged file, which is **encrypted with the existing document key**. It is **not posted to the employee record until D8 is decided**; the preview says so. Bank details are posted as they are today. |
| 7 | Who uploads and posts | Uploader: Payroll Administrator or Company Administrator. **A different user posts** (the same separation as a handover). |
| 8 | No job queue, no object storage | A database job table processed by the existing scheduled-job mechanism; the uploaded file is kept encrypted in the database for **90 days** (a setting). |
| 9 | Rollback | Deletes only the rows the batch created, only when nothing else refers to them (no payroll, no later edit); otherwise it refuses and lists what blocks it. Needs a batch id on each created record (phase 2 migration). |
| 10 | Minimum wage | A company setting with **no value until the founder supplies one**; the check is off until then. I do not supply a figure. |
| 11 | Quota is one number per site | A new quota table per client, site, grade (and shift when used). Over-quota is a warning that can be acknowledged. |
| 12 | `% of basic` components | The structure sheet's percentages are of gross, as the app does today. The calculation method on PAY_COMPONENTS is kept for the record. **To confirm.** |

## 3. Phases (one commit each; a PR per phase)

1. **Template: schema definition, generator, CLI, sample workbook, tests.** No database, no migration. *(this PR)*
2. **Staging and validation:** import batch, staging row and issue tables; batch-id columns; streamed reader (25,000 rows); upload page, preview, error report and annotated copy. Migration, needs the founder's "go".
3. **Posting and reconciliation:** upserts on natural keys, versioned structures, deployments, pending pay proposals, reconciliation report, idempotency.
4. **Rollback, history, permission and retention.**
5. **Opening balances and period inputs** (needs its own engine plan).

## 4. Phase 1 design

- `src/lib/bulk-onboarding/schema.ts`: the ONE definition (sheets, fields, lists, template version, schema hash). The generator, the validator and the importer all read it.
- `src/lib/bulk-onboarding/split.ts`: the pure, exact (kobo) split of a gross by percentages, the rounding difference going to Basic. The server's twin of the workbook formula.
- `src/lib/bulk-onboarding/template.ts`: builds the workbook with `exceljs`. Plain functions only (INDEX, MATCH, SUMIFS, COUNTIFS, IFERROR, IF, SUM, ROUND, COUNTA and the like): no dynamic arrays, LET or XLOOKUP.
- `scripts/bulk-onboarding-template.ts` and `npm run onboarding:template` (`-- --out file.xlsx --modules hr,billing --sample`).
- Tests: schema integrity, hash, sheet order, hidden META, named lists, drop-downs, protection without a password, formulas use only allowed functions, module variants, the split rule, a filled sample for two clients.

## 5. What this does NOT do

It reads and writes nothing in the database, so it cannot change pay. Opening balances, posting and rollback are later phases.
