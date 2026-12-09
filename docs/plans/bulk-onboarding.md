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

## 4b. Phase 2 design (staging and checking; founder said "use your defaults, go for phase 2" on 2026-12-09)

What it does: a Payroll Administrator or Company Administrator uploads the filled workbook; the server stores it **encrypted**, reads it as a **stream**, checks every row against the workbook's own rules and against what the company already has, and shows a preview: counts to create and to update per sheet, every error and warning with sheet, row and column, an error report (CSV) and an annotated copy of the workbook. **It posts nothing.** Posting is phase 3 and needs a different user.

Files: `reader.ts` (stream reader, pure), `validate.ts` (checker, pure, no database), `src/server/services/onboarding-batch.ts` (loads the company's reference data, stores the batch, runs the checker), an upload route (`/api/onboarding/upload`, multipart, like the documents upload), an action for "check again" and "discard", and the page `/settings/onboarding` (or under Workforce; to be placed next to the employee import).

Decisions (my defaults; tell me if one is wrong):

| # | Decision | Why |
|---|---|---|
| a | **No staging-rows table.** Two tables only: the batch (with the encrypted file in its own 1:1 table) and the issues. Posting (phase 3) re-reads the encrypted file and runs the same checker again. | Staged rows would hold names, phones, NINs and bank accounts a second time in plain database columns. The brief wanted staging so that posting is safe; re-reading the stored file and re-checking gives the same safety with no second copy of personal data. Deviation from section 3, phase 2. |
| b | **Checked inside the upload request** (up to 25,000 rows), not by a background job. The batch has a status so a job can pick up a stuck one later. | Reading 25,000 rows as a stream and checking them in memory takes seconds. A job table and a cron add moving parts for no gain yet. Deviation from section 2, row 8; revisit if a real file takes too long. |
| c | **The batch-id columns on the records that posting creates** (Client, Beat, Employee and so on) move to phase 3's migration. | Nothing is created in phase 2, and a column nothing writes is dead weight. Phase 3 adds them with posting, phase 4 uses them for rollback. |
| d | **File limits:** 10 MB, 25,000 filled rows on a sheet, only the current template version (an old or altered file is refused with a message). | The app's request limit is about 12 MB. The blank template is already 1.1 MB. |
| e | **The file is kept encrypted for 90 days** (`retainUntil`), then it must go. The job that deletes it is phase 4; until then nothing deletes it and the batch page says when it is due. | Section 2, row 8. |
| f | **A switch per company, default OFF** (`bulkOnboardingEnabled`), like the attendance lock. While it is off the page says so and the upload route refuses. | CLAUDE.md rule 8. |
| g | **Audit:** upload, re-check and discard are audited with ids and counts, never a name, NIN or account number. The issue messages never repeat a personal value. | CLAUDE.md audit and privacy rules. |
| h | **A grade must already exist in the company** (its job categories); a grade that does not is an error, nothing is created silently. The same for the pay day and proration (must equal the company's). A client or site already in the company is accepted as "will be updated". | Section 2, rows 4 and 11. Creating job categories is a business decision, so it waits for your say. |
| i | **A staff number already in the company means "update that person"**, shown as information. **To confirm before phase 3:** whether posting uses the staff number from the file as the employee number (the employee import generates numbers and ignores them). | The brief makes the staff number the key; the existing import does not. |
| j | **Shift:** the template offers Day / Night / Rotating; the application's shift values are Day, Night and Full. "Rotating" has no equivalent. Checked as a list only; how it is posted is decided in phase 3. | Found while reading the schema; listed as a finding. |

Database (additive, one migration with a `down.sql`): enum `OnboardingBatchStatus`; tables `OnboardingBatch` (organisation, file name, size, SHA-256, template version and hash, status, counts per sheet as JSON, error and warning totals, who uploaded, when, retain-until), `OnboardingBatchFile` (the encrypted bytes, nonce and tag; the key is the existing document key and the batch id is bound into the encryption), `OnboardingIssue` (sheet, row, column, severity, code, message); one switch on `Organization`. **The migration is written and tested on the test database only; it is NOT applied to the development database until you say so** (the two D7 migrations are still waiting for the same go).

Tests: the reader and the checker are tested without a database (`tests/unit/bulk-onboarding-validate.test.ts`); the service, the route, tenant isolation, the switch, the permission and the audit are tested against the test database (`tests/integration/onboarding-batch.test.ts`).

## 5. What this does NOT do

It reads and writes nothing in the database, so it cannot change pay. Opening balances, posting and rollback are later phases.
