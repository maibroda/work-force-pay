# Phase G: industry starter lists (first slice, 2026-12-15)

Source: `docs/plans/platform-redesign-audit-2026-12-14.md`, row G ("category lists, templates, the guided setup") and open question Q5 ("which industries first?"). The founder said "continue"; Q5 was never answered, so this slice uses the audit's own suggestion (security stays; driver outsourcing, cleaning, administrative) and is built so the lists are easy to correct.

## The audit's unchecked item: where is "guard" assumed in logic?
Checked in `src/`. **Nowhere in logic.** Job categories are per-company rows (`EmployeeCategory`), and rates, structures, deployments and the work register all reference a category id, not the word "guard". The word appears only in:
- user-facing wording: the bulk onboarding page description ("clients, sites and quota, salary structures and guards"), the over-quota warning in `src/lib/bulk-onboarding/validate.ts:485` ("N guards are placed here but the contract pays for Q"), and a quote helper comment;
- the example "GUARD" in the employee import template (`src/lib/employee-import.ts:50`);
- test and seed data (a "Security Guard" category).
Not changed in this slice (wording, and the over-quota message is matched by tests). Suggested: say "people" or "staff" in those two user-facing places when the founder confirms.

## What this slice does (NO migration)
A **starter list** is a line of work's usual job categories (code, name, one-line description), added in one step on Employees, Employee categories.
- `src/lib/industry-templates.ts` (pure): four lists (Security services, Cleaning and facility services, Driver outsourcing, Administrative and office staffing) and `planApplication` (what adding a list would do).
- `src/server/services/industry-templates.ts`: `industryTemplatePlans` (read) and `applyIndustryTemplate` (write, in one transaction, one audit entry `CATEGORY_TEMPLATE_APPLY`). Needs `employee.manage`; viewing needs `employee.view`.
- A list carries **labels only**: no pay, rate, percentage, tax, hours or contract term, so adding one can never decide what anyone is paid. A test fails if a list ever contains a figure or a pay word.
- A category is skipped (and reported) if its code or its name already exists in the company, so adding a list twice adds nothing and never edits or duplicates your own categories. Judged on the caller's own company only.
- The audit expected a templates table (a small migration). Static lists in code need none; if the founder wants to edit lists in the app, that is a later, separate slice with its own migration.

## Assumptions for the founder to correct
- The four industries and every category name and code in the lists are my suggestions, not rules. Please correct them.
- The lists add categories only. Salary structures, rate cards and leave policies per industry are NOT included: they carry pay and statutory consequences and need the founder's figures.

## Not in this slice
Salary structure templates per industry, a guided "new company" setup that picks an industry, editing lists in the app, and bulk onboarding phases 3 to 5 (phase 3 still waits on the founder's answers recorded in the bulk onboarding plan).
