# Plan: the People Suite (Workforce + HR + Payroll) as a standalone product (Gate 2)

**Status: a plan for the founder's "go". No code, migration, permission or screen is changed by this document.** Written 2026-12-09 from the founder's "master prompt v2" (Core HR & Payroll application isolation). It follows the Gate 1 audit (in the conversation of 2026-12-09; the findings that matter are repeated in section 1). Payroll is a critical module under `CLAUDE.md`: every phase that touches it needs tests first, the golden datasets green and an explain-back note, and where a pay rule is unclear I stop and ask.

## 1. What the audit found (checked in the code)

- **Most of the entitlement machinery the prompt asks for already exists** (`docs/plans/module-entitlements*.md`, steps E1 to E6, merged): a 16-module catalogue with dependencies and plans (`src/lib/entitlements/`), `Subscription`, `SubscriptionModule` and an append-only `SubscriptionEvent`, a platform-wide switch per module (OFF, REPORT, ENFORCE) held by `SUPER_ADMIN` alone, server guards on actions and API routes, menu filtering (`pageAllowed`), a CI test that every page, action and route declares its module, a configurator, provisioning and plan change. **Every switch is OFF, so no company is enforced today**, and the switch cannot be turned on while any company has no subscription.
- **Missing against the prompt:** a way for a company administrator to ask for a module; a platform screen listing companies, their modules and pending requests; a default for new companies that matches section 2 of the prompt. **Correction (2026-12-09, found in S1):** a read-only company page already exists at `/settings/subscription` (plan, modules, dates, history; it says "ask whoever looks after your account"), so S2 adds the request button and the platform screens to it rather than a new page. New client organisations are made only in `bureau.ts` `onboardClient` and get the Payroll Core plan (the bureau's own product); the seed gives every demo company the Workforce Suite plan.
- **Couplings that stop the three core modules running alone:**
  1. `payroll.ts` `lockRun` calls `postRunToGl` (`accounting.ts`).
  2. Payroll, leave, inputs, hourly pay and attendance approval import `operations.ts` for `assertPeriodEditable` (it reads only payroll periods) and `deploymentOn` (a read of the employee's deployment record). Both belong in the core.
  3. The pay engine (`rates.ts`) reads client contract rates; a personal pay rate is already tried first.
  4. `hr-overview.ts` reads the kit value from `inventory.ts` (a widget).
  HR's `./contracts` import is employment contracts, not client contracts: no coupling.
- **Multi-tenancy** is an `organizationId` column scoped in application code on the models (no row-level security).
- **Not yet audited** (each is a Gate 2 task below): a Working / Partial / Stub verdict per screen across the 328 pages; background jobs; whether every report exports PDF and Excel; how HR transactions (transfer, promotion, exit) update the Personnel record; and how much of sections 6 to 8 of the prompt (configurable approval workflows, reversal and correction controls, final settlement, attendance close, and so on) already exists.

## 2. Decisions I have taken (tell me if one is wrong)

| # | Decision | Why |
|---|---|---|
| a | **Extend the existing entitlement system; do not build the prompt's `modules` / `company_modules` tables.** The prompt's `company_modules` is `SubscriptionModule`; `module_requests` is the one table that is new. | Two systems for one job would disagree. The existing one has the audit trail, the append-only history and the CI declaration test already. |
| b | **The "People Suite" is not a new plan and not a code fork.** It is the existing "HR + Payroll" plan plus the analytics module, chosen for a new company by the deployment profile `EDITION=people_suite` (`full` gives the Workforce Suite; **unset keeps today's Payroll Core**, so a payroll bureau's onboarding does not change). | A new plan key would add a fifth option to the configurator's quotes and touch the price book; this needs neither. |
| c | **The platform administrator is the existing `SUPER_ADMIN` role** (the only holder of `subscription.manage`). A company administrator can only ask. | Already enforced and tested. |
| d | **Nothing is enforced until the last phase.** Every earlier phase keeps the switch OFF. | A wrong declaration could lock a client out of something it uses; E3's own rule. |
| e | **The statutory table in the prompt is not loaded as authoritative.** Rates stay effective-dated settings that your adviser verifies; I load nothing from the prompt without your say, and the open points it lists (employer pension 18% or 20%, NHIA rate) stay open. | `CLAUDE.md` rule 3. |
| f | **Decoupling is done with small ports and no behaviour change**, with the old import paths re-exporting, so the golden payroll tests prove nothing moved. | Payroll is critical. |

## 3. Phases (one pull request each; each stops for your "go"; the app works after each)

| Phase | What | Database | Done when |
|---|---|---|---|
| **S0. Baseline** | Golden datasets and the full suite recorded green; payroll for 1,000 synthetic employees timed (acceptance test 12); the audit gaps in section 1 closed: per-screen verdicts (with a browser check of each core screen), background jobs, report exports, the HR-to-Personnel path, a feature matrix of prompt sections 6 to 8 against what exists. | None | A report you can read: what works, what is partial, what is missing. |
| **S1. Default for new companies** | `EDITION` and `src/lib/edition.ts`; `onboardClient` gives a new company the edition's plan. **Built.** The demo companies are NOT moved yet (see question 5). | None | Unit and integration tests: each edition gives exactly its modules; an existing company is unchanged. |
| **S2. Ask for a module (merged as #323; the Modules & plan page is the existing `/settings/subscription`; platform screen `/settings/module-requests`; the notification and the waiting-requests badge are built on branch `s2-platform-notification`, no migration)** | `ModuleRequest` table; Settings, "Modules & plan" page (what is on, "Request a module"); platform screen: companies, per-company modules (through the existing subscription services), pending requests, approve or decline with note; audit; a notification to the platform administrator. | One additive migration with `down.sql` (needs your go) | Tests: a company administrator cannot activate; a request is audited; another company sees none of it. |
| **S3. Ledger posting behind a port** | `JournalSink`: with Accounting off, payroll lock writes a balanced journal export (CSV and Excel in a documented layout) and nothing else; with Accounting on, the same posting as today. | None | Golden payroll unchanged; a company with no accounting locks a run; a test proves the export balances. |
| **S4. Operations out of the core** | Move `assertPeriodEditable` and `FROZEN` to a core payroll-period module and make `deploymentOn` a Personnel read (old paths re-export). Payroll inputs by manual entry and Excel import with a template, as today. | None | No import from the core modules into `operations.ts` remains; golden payroll unchanged. |
| **S5. Pay without client contracts** | A client site / cost-centre dimension on the deployment record (the existing cost-centre and dimension services are the starting point); the pay engine tolerates companies with no client contract. **If this needs a pay rule, I stop and ask.** | To be known after S0 | A payroll-only company with personal pay rates runs end to end. |
| **S6. One change service for HR and Personnel** | Whatever S0 finds missing: every HR transaction that changes an employee fact goes through one service with effective date, history row and audit entry. | None expected | Transfer, promotion, confirmation, salary change and exit each update the Personnel record with history. |
| **S7. Menu, mobile, dashboard, reports** | The menu shows only active modules and names as in the prompt; mobile drawer checked; the dashboard and the Reports and Analytics sections show only active modules' figures (widgets register by module); an honest empty state. | None | Acceptance tests 1, 5, 11. |
| **S8. Turn on, one module at a time** | Give every company a subscription (the switch refuses otherwise), then REPORT mode, read what it would have refused, then ENFORCE, optional modules first; the "not active on your plan" page; acceptance tests 6 to 10. | None | All 12 acceptance tests reported PASS or FAIL with evidence. |

Rough size, to be firmed up after S0: S1 about 2 pull requests, S2 about 4, S3 about 3, S4 about 4, S5 about 3, S6 about 3, S7 about 3, S8 about 4. Around 26 pull requests; the order can change.

## 4. What I will not do

- Delete or rewrite any module, table or data; every migration is additive with a reversal.
- Change a pay, tax or statutory rule without your rule in writing; load the prompt's statutory values without your say.
- Turn enforcement on before S8, or for a company that has no subscription.
- Build features of sections 6 to 8 that already exist in some form; S0 lists what is missing, and each gap is a separate plan for your decision.
- Build billing, bank file formats (you will supply them), payslip e-mailing (you will confirm), or invent policy values (overtime, shift, night, leave, probation, loans): I build the configuration screens and you supply values.

## 5. Risks

- **Locking a company out of what it uses** (S8). Mitigation: REPORT mode first, a subscription for every company before any switch, one module at a time, the declaration test already in CI.
- **A regression in payroll** (S3 to S5). Mitigation: no behaviour change, re-exports, golden datasets green on every commit.
- **The suite is slow** (over an hour locally, and three entitlement tests timed out under load once). Mitigation: run it once at the end of each phase; CI is the judge.
- **Scope:** sections 6 to 8 of the prompt list far more than the three core modules may lack. S0 measures it before anything is promised.

## 6. Questions for you

1. Is the default People Suite plan exactly: core, HR, payroll, self-service and analytics (Reports and My Workspace are part of the core)?
2. Agree to decisions a to f above, especially (a) extend the existing system?
3. The order: S0 first, then S1 and S2; and where it sits against bulk onboarding 3b (blocked on your five answers), the user manual, D7 slice 3 and applying the pending migrations to the dev database.
4. Does your adviser want to verify the prompt's statutory table before S8, or is it only a reference for the settings screens?
5. **Which company is the "full" demo?** The prompt asks to move the existing demo company to the People Suite and keep a separate full one. Today every demo company has the whole Workforce Suite, and the main demo (Demo Security Services, with the 110 employees, 20 sites and rosters) is the one that shows Operations and Clients. If it were moved, the demo would lose those screens once enforcement is on. Options: keep it on the whole suite and make a new, smaller People Suite demo company (more seed data to write), or move it and keep the smaller demo client as the full one (it has little data). I have not changed the seed.
   - **Answered by the founder, 2026-12-09:** Demo Security Services (DSS) is the "full" demo company: all modules stay on, internal demos and regression tests only, its modules never turned off, synthetic data only. Every other demo company moves to the `people_suite` default.
   - **Condition not yet met (found 2026-12-09, read-only look at the development database):** DSS must hold no real client or employee data, and I cannot confirm that. The development copy has 114 employees (a fresh seed makes 110). Of the four extra, one (EMP-000111, created 2026-09-21) has a full name with bank account, tax identifier and pension PIN all filled in, which is what a real person's record looks like, not the seed's invented ones; two are obvious tests; one is unclear (EMP-000113). Two clients are not in the seed's list (CLT-0006 and CLT-0007, "test"). Nothing was changed or copied. A fresh seed (the test database, CI) is synthetic. So: no company has been moved. The founder decides how to clean the development copy (remove those records through the app, or reset and reseed the development database, which is destructive and needs a go).

When you say "go", I start with **S0**, which needs no migration.
