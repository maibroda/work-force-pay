# People Suite, step S0: baseline and audit report

Written 2026-12-09. Follows `docs/plans/core-suite-isolation.md`. **Nothing in the application was changed by S0**: the only new file in the code is a test, `tests/integration/payroll-scale-monthly.test.ts`. No migration.

**Correction (found in S1):** the plan said there was no "Modules & plan" page. There is a read-only one at `/settings/subscription`; S2 extends it. See the plan.

## 1. Baseline numbers (measured, not estimated)

| Check | Result |
|---|---|
| Full suite (run on the bulk onboarding phase 3a branch, which includes the golden payroll datasets and the CI guard tests) | 423 of 424 files and 5,278 of 5,281 tests pass (7 todo). The 3 failures are timeouts in `entitlements-jobs.test.ts` (two at 120 s) that pass 10 of 10 when the file is run alone; cause not proven (likely database load from a long run). |
| Hourly payroll, 3,000 people (existing test, rule 12) | recalculation **173.5 s**; on the gross-earnings basis **221.3 s**; limit 600 s |
| **Monthly-salaried payroll, 1,000 people, no client, no contract, no site (new test)** | first calculation **16.6 s** (limit 200 s); every person's gross equals their pay rate; gross = net + deductions for every record; no critical issue |
| Typecheck | clean (11.7 minutes at the 6 GB heap) |

So **payroll already runs, with correct figures, in a company that has no client, contract, site or deployment**, and fast. That is the standalone case acceptance test 4 and test 12 ask for, for the monthly basis.

## 2. Couplings from the core modules to optional modules (confirmed in the code)

| From | To | Kind | How to decouple (phase) |
|---|---|---|---|
| `payroll.ts` `lockRun` | `postRunToGl` in `accounting.ts` | calls the general ledger at lock | a journal port; with Accounting off, a balanced journal export and no posting (S3) |
| `payroll.ts`, `leave.ts`, `inputs.ts`, `hourly-pay.ts`, `attendance-approval.ts` | `operations.ts`: `assertPeriodEditable`, `FROZEN`, `deploymentOn`, two mismatch constants | the lock on a frozen payroll period (reads payroll periods only) and a read of the employee's deployment record | move the lock to a core payroll-period module; `deploymentOn` becomes a Personnel read; old paths re-export (S4) |
| `rates.ts` pay engine | client `ContractRate` | a personal pay rate is tried first; the contract rate is the fallback | already tolerant (see section 1); S5 only adds the cost-centre dimension |
| `hr-overview.ts` | `inventory.ts` (kit value), `contracts.ts` (employment contracts: not a coupling) | a dashboard widget | an optional widget (S7) |
| Employees menu entry "Assignments" | `/operations/deployments` (`operations.view`) | a Personnel menu item that opens an Operations page | a Personnel deployment page (S4/S7) |
| Staff movements (transfer, redeployment, secondment) | `operations.ts` `createMovement` / `approveMovement`; the target must be a client site (a `Beat`) | HR's movements are an Operations feature | a movement to a department or location in Personnel; the site target stays optional (S6) |
| Cron jobs | `/api/cron/*` (13 routes): none checks a module in the route; the sales jobs check the company's sales switch inside the service | jobs run for every company | declare each job's module; the accounting and sales jobs skip a company without the module (S8) |

## 3. Findings against sections 6 to 8 of the prompt

The "evidence" column is what I found in the code and tests, not a click-through. **I did not click through each screen**: CI already renders every page for every role (the smoke test) and the areas below have the test files shown, so "Working" means "built and tested", not "reviewed by hand".

| Area | Verdict | Evidence |
|---|---|---|
| Employee master, onboarding, documents, next of kin, guarantors, dependants, bank and pension and tax details, change requests with approval, import with duplicate detection | Working | 18 pages; 134 test files touch these services |
| Bulk import from Excel with template, dry run and error report | Working | `employee-import.ts` and the bulk onboarding workbook (phases 1 to 3a) |
| Categories, departments, one branch table | Working; **no location table and no job-grade or salary-grade table** (job categories and salary structures stand in) | `schema.prisma` |
| Sites, deployments, establishment (approved versus actual) | Working, inside Operations (see section 2) | `Beat.approvedStrength`, `Deployment` |
| Document expiry alerts, uniform and kit | Working | `document-register.ts`, `inventory.ts` |
| HR: leave, probation, recruitment (with requisitions), discipline, performance, training, welfare, grievances and enquiries, exit and settlement, loans | Working (53 HR pages; 75, 15, 30 and 21 test files across these) | `hr*.ts`, `leave.ts`, `recruitment*.ts`, `settlements.ts`, `loans.ts` |
| **HR transactions update Personnel through one service with history** | **Missing.** Applying a promotion requires the person to change the employee's category first and then "mark it applied" (`career.ts` `applyPromotion`); there is no single timeline or shared change service | `career.ts` |
| **Configurable approval workflows** (steps and approvers per request type, delegation, escalation) | **Missing as a general feature.** Each request type has its own approval (change requests, second person, movements, pay rates, attendance, exits); there is no workflow definition table | no workflow model in the schema |
| Payroll: runs, controls, maker-checker, supplementary runs, final settlement, bank files, payslips, PFA and tax schedules, hourly pay | Working (28 pages; 69 test files) | `payroll.ts`, `payroll-controls.ts`, `payments.ts`, `payment-file.ts` |
| **Reversal of an approved run** | **Partial.** A supplementary run exists (`createSupplementaryRun`); I found no reversing run with reason and approver | `payroll.ts` |
| **Payroll journal export (CSV or Excel)** | **Missing.** Payroll posts to the ledger or does nothing | S3 builds it |
| **Year-to-date figures on the payslip** | **Not found** (the words appear only in the pension summary and My Workspace) | grep |
| Statutory remittance tracker | Partial: a `StatutoryRemittance` table with status and reference per run; I did not check due dates, penalties or overdue flags | `schema.prisma`, `reports.ts` |
| **Payroll groups** | **Missing** (no model) | `schema.prisma` |
| Reports and Analytics | Working; 15 API routes export files; I did not verify PDF and Excel on every report | 18 analytics pages, 2 report pages |
| Dashboard figures | Computed from the database (no hard-coded figures in `analytics.ts` or the dashboard page); I did not check each tile | `analytics.ts` |

## 4. What this changes in the plan

- **S3** also covers the missing payroll journal export.
- **S4** grows slightly: the Employees menu entry and the deployment read.
- **S6 grows** and is the first place I will need your decisions: a movement to a department or location without a client site, one shared change service with a history row, and what a promotion should do to the employee's category and pay.
- **Two gaps are not in the plan yet and need your decision before they are:** a general configurable approval workflow (large; it replaces six existing, tested approvals), and payroll groups, reversal runs and year-to-date payslip figures (payroll rules: I stop and ask). I recommend each becomes its own plan after S1 and S2.
- **No payroll rule was changed or assumed in S0.**

## 5. Questions

1. S1 (default plan and companies) and S2 (ask for a module) are next, in that order: "go"?
2. Do you want the general configurable approval workflow, payroll groups, reversal runs and year-to-date figures planned now, or left until S8 is done?
3. The three entitlement-job tests that timed out under load: let CI decide, or should I look into them now?
