# Bulk onboarding workbook: developer notes

The plan, the defaults taken and the five phases are in `docs/plans/bulk-onboarding.md`. This note covers what exists after **phase 1** (the template only: no database, no upload yet).

## What exists

| File | What it is |
| --- | --- |
| `src/lib/bulk-onboarding/schema.ts` | THE one definition: every sheet, every column (label, kind, required / conditional / optional, rule in plain words, database target, drop-down list), the lists, the seeded pay components, the template version and the schema hash. The generator, the upload check (phase 2) and the posting step (phase 3) all read this file, so a column can never be in one and missing from another. |
| `src/lib/bulk-onboarding/split.ts` | The exact split of a gross into components by percentage (whole kobo, round half up, Basic takes the rounding difference). The server's twin of the formula in the workbook. |
| `src/lib/bulk-onboarding/template.ts` | Builds the `.xlsx` from the schema (exceljs). |
| `src/lib/bulk-onboarding/sample.ts` | Fictional two-client dataset used for the sample workbook and the tests. Invented names, numbers and accounts only. |
| `scripts/bulk-onboarding-template.ts` | Command line: `npm run onboarding:template`. |
| `tests/unit/bulk-onboarding-template.test.ts` | 28 tests, no database. |

## Making the files

```powershell
npm run onboarding:template                       # blank template
npm run onboarding:template -- --sample           # the same, filled with the fictional sample
npm run onboarding:template -- --modules hr,billing   # also show the HR and billing columns
npm run onboarding:template -- --out C:\temp\t.xlsx
```

Default output is `docs/bulk-onboarding/WorkforcePay-onboarding-template.xlsx` (or `...-SAMPLE.xlsx`). The generated files are not committed: they are built on demand.

## How to add a column

1. Add one `f(...)` line to the right sheet in `schema.ts`: key, heading, kind, need, the rule in plain words (a required or conditional column MUST have one: a test fails without it), the database target, an example.
2. If it is a drop-down, add its values to `LISTS` (or point it at a list that exists).
3. If the column is only for the HR or billing module, give it `module: "hr"` or `"billing"`: it is hidden unless that module is chosen, and its heading never changes.
4. Add it to the sample if it is a required column, and run the tests.
5. Raise `TEMPLATE_VERSION` (minor for a new optional column, major for anything that changes how an old file would be read). The schema hash in the hidden META sheet changes by itself; the upload (phase 2) refuses a file whose hash it does not know.

## How to add a pay component

A pay component is a row of `SEED_COMPONENTS` in `schema.ts`. Adding one adds its percentage and amount columns to SALARY_STRUCTURE and changes the schema hash, so raise `TEMPLATE_VERSION`. The component list is fixed per template version on purpose: the workbook cannot be sent with a component the server does not know.

## Things to know

- **No statutory value is in this code.** Tax, pension, NHF and the like come from the effective-dated settings when the data is posted; the workbook only carries what the company supplies.
- **Protection has no password.** Sheets are protected so that headings and formulas are not overwritten by accident; it is not a security control. Real checking happens on the server (phase 2).
- **Formulas are plain** (IF, COUNTIFS, SUM, ROUND, MATCH, HYPERLINK...): no dynamic arrays, LET or XLOOKUP, so older Excel and LibreOffice work. A test enforces the allowed list.
- **Capacity:** GUARDS accepts 30,000 rows with drop-downs; the row-check formulas fill the first 5,000 (see `CAPACITY` in `template.ts`). Beyond that the server's check is the authority.
- **NIN** is in the template but, until the field-encryption decision (D8), will be kept only in the encrypted staged file and never in a new Employee column.
- After a save and reload, exceljs expands each drop-down range into one entry per cell; read the validation of a cell, not of a range, when testing.
