# Plan: HR Analytics & Workforce Intelligence (repository audit, gap analysis and implementation plan)

For the founder to read and answer. **Nothing here is built, and no code, migration or setting has been changed.** Written 2026-12-02 in answer to the "HR Analytics & Workforce Intelligence" specification. Your standing rules apply: small steps, tests first, never assume a business rule (so the definitions in section 5 are yours to confirm), synthetic data only, a reversible migration for each piece, an explain-back note for anything touching pay or access control, **no merge without your explicit approval**. A KPI built on missing data shows a **data-quality warning, never an invented number**.

## 1. What the specification asks for, in my words

An analytics module with five areas (engagement and eNPS; turnover and retention; recruitment efficiency; productivity and performance; workforce cost versus business impact), a CEO executive dashboard with KPI cards (current, previous, variance, target, status, trend), management alerts with an action tracker, downloadable reports (PDF, Excel, CSV), and role-based access, all adapted to Nigerian employment and organisation structures, built from **real application records**, reconciling to payroll, finance, recruitment and exit records, and reproducible historically.

## 2. Repository audit (verified in the code on 2026-12-02)

### 2.1 What already exists, area by area

| Area | Exists today | Notes |
|---|---|---|
| **Engagement** | `Survey`, `SurveyQuestion` (kinds **SCALE** and **COMMENT** only), `SurveyAccessCode` (single-use, hashed), kiosk sessions, `SurveyAggregate` (anonymised results kept after raw answers are deleted), a "what the company is doing about it" note visible to every invited employee, results broken down by **role or department** only | No 0 to 10 eNPS question, no dimension tags (salary, supervisors, safety and so on), no breakdown by branch, state or category, no action tracker |
| **Turnover** | Attrition report (`/hr/attrition`): turnover rate from average headcount, voluntary versus involuntary, early leavers, breakdowns by reason, category, department and tenure; 13 exit reasons (`ExitReasonCategory`); exit records with exit interview fields; `StaffMovement` for transfers | New-hire retention at 30/60/90/180/365 days, cohort retention, and "transfers are not exits" need checking against `StaffMovement` before building |
| **Recruitment** | `JobRequisition` (approval, publication, deadline, target start, cost centre), `Candidate` (with a `source` enum), screening, shortlists, selection, `JobOffer` (statuses including ACCEPTED), checks, internal applicants | **No recruitment cost lines**, no recorded **offer-accepted date** (to verify), no funnel or ageing report, no service-level targets |
| **Productivity** | Appraisals, `AppraisalCycle`, KPIs, `AppraisalKpi`, performance improvement plans; work register and time entries for attendance and hours; `/analytics/workforce` overview | Nothing configurable by industry; no absenteeism definition |
| **Cost** | `/analytics/workforce-cost` (employer cost = total earnings + employer pension), `/analytics/contract-profitability`, variance, cost centres, `TrainingCostLine`, `TrainingBudget`, `TrainingEffectiveness`; `ClientInvoice` for revenue | No HMO, welfare or other benefit cost records; no HR-initiative tracker |
| **Structure** | `Employee` has `categoryId`, `departmentId`, `stateOfResidence`, `employmentDate`, `status`; `EmploymentType` (PERMANENT, FIXED_TERM, PROBATION, CASUAL, CONSULTANT, INTERNSHIP); `Region`, `Branch` and `ProfitCentre` models | **`Region` and `Branch` are accounting dimensions on journal lines; employees are not linked to them.** No grade or cadre, no legal-entity or subsidiary level, no flags for part-time, daily-paid, commission-based or outsourced |
| **Access** | The existing role system, delegated HR officers by function grant, `hr.view` and `payroll.view` permissions, the tamper-evident audit log | No CEO or operations-analytics role |

### 2.2 Gap against the five metrics

1. **Engagement:** a 0 to 10 eNPS question and its classification, dimension tags for the 14 indicators, breakdown by branch, state and category, minimum group sizes so small groups cannot be identified, and a management action tracker.
2. **Turnover:** new-hire and cohort retention, confirmation that transfers are never exits, a data-quality warning when the exit reason is not recorded.
3. **Recruitment:** recruitment cost lines (a new table, like training cost lines), an offer-accepted date, requisition opened date definition, funnel stages, vacancy ageing, configurable service-level targets.
4. **Productivity:** a configurable indicator definition per industry (the guarding set first), an agreed absenteeism denominator, revenue per employee from invoices.
5. **Cost:** benefit and welfare cost records, a defined list of HR expenditure, and an HR-initiative tracker with baseline, target and actual, without claiming an HR initiative caused a business result.
6. **Executive layer:** KPI definitions, targets, previous-period comparison, status, **monthly snapshots so historical reports reproduce**, alerts and an action tracker, and report exports.

## 3. Proposed design

- **One metric-definition registry** (name, formula text, source tables, denominator, data-quality rules) so every KPI has a documented definition shown with the number and in every report.
- **Server-side calculators** that read the existing tables; **no parallel payroll or headcount engine**. Payroll cost always comes from stored payroll records, revenue from invoices, exits from exit records, so each figure can be **reconciled** (acceptance criteria 4 to 7).
- **Snapshots:** a monthly stored result per metric and filter set, so a report made today for last March gives the same answer next year.
- **New tables only where nothing exists:** `MetricTarget`, `MetricSnapshot`, `HrAlert` and `HrActionItem`, `RecruitmentCostLine`, `HrInitiative`, survey dimension and group tags, and the employee classification fields the decisions in section 6 require.
- **Privacy:** engagement results never show a group smaller than a minimum size; analytics sees counts and percentages, not named people, unless the user already has that permission; every export is permission-checked and audited.

## 4. Pieces, in order (each its own pull request; tests first; reversible migration)

| # | Piece | Needs a migration? |
|---|---|---|
| **A1** | Executive dashboard shell with the metric registry, KPI cards and data-quality warnings, using **only data that exists today** (headcount, turnover, workforce cost, revenue where invoiced) | Small |
| **A2** | Engagement: 0 to 10 eNPS, dimension tags, more breakdowns, minimum group size, action tracker | Yes |
| **A3** | Turnover and retention on top of the attrition report (cohorts, new-hire retention, transfers) | Probably none |
| **A4** | Recruitment: cost lines, offer-accepted date, funnel, ageing, targets | Yes |
| **A5** | Productivity: industry indicator sets (guarding first), absenteeism, revenue per employee | Yes |
| **A6** | Workforce cost and HR investment: benefit costs, initiative tracker | Yes |
| **A7** | Alerts, reports (PDF, Excel, CSV), CEO scorecard, audit of exports | Yes |
| **A8** | Security and performance hardening for large workforces | No |

## 5. Definitions I need you to confirm (never assumed)

1. **Headcount:** direct employees only, **outsourced workforce excluded** (the specification says not to mix them). Included: permanent, fixed-term, probation, casual; excluded: consultants, interns? **Default: count permanent, fixed-term, probation and casual; list consultants and interns separately.**
2. **Average headcount** = (opening + closing) / 2, exactly as in the specification. **Default: yes.**
3. **Voluntary exits:** resignation, retirement, abscondment? **Default: resignation and retirement voluntary; abscondment, termination and redundancy involuntary; end of contract and death reported separately.** (This is what the attrition report does today; I will check and match it.)
4. **Revenue:** invoiced revenue for the period from client invoices, **excluding VAT**. **Default: yes.**
5. **Workforce cost:** payroll earnings plus employer pension and the employer statutory costs already stored; **never** employee deductions or loans. **Default: yes.**
6. **Absenteeism** = unauthorised absence days / scheduled working days. **Default: yes.**
7. **Minimum survey group size** before a breakdown is shown. **Default: 5.**

## 6. Decisions I need from you

1. **Branch and state reporting.** Employees are not linked to a branch or region today (they are accounting dimensions). Link the employee to a branch, or report by the **site they are deployed to** and their state of residence? **Default: report by deployed site and state of residence first; add an employee branch field only if you want it.**
2. **Multi-company.** Is "consolidated" one company's departments, or a **group of companies** (a bureau's clients)? **Default: one company at a time; a bureau-wide group view later.**
3. **Employee classification.** Add flags for part-time, daily-paid, commission-based and **outsourced**, and a **grade and cadre**? **Default: add them in A1/A3 only if the dashboard needs them; otherwise defer.**
4. **Industry.** Guarding first for the productivity indicators? **Default: yes** (post coverage, shift fulfilment, attendance, absenteeism, overtime hours, revenue per deployed operative).
5. **Order.** Start with A1. **Default: yes.** Where this competes with the **legal governance plan** (`legal-governance-plan.md`), I recommend **legal governance G1 first**, because every payroll policy is still OUTSTANDING; analytics can follow.

## 7. Risks

- **Data quality is the main risk.** Exit reasons, offer dates and benefit costs are not always recorded. The module will show "not enough data" with the reason, never a made-up figure.
- **Survey anonymity.** Extra breakdowns can identify people in small teams; the minimum group size is a control, not a guarantee.
- **Scope.** The specification is five products. The pieces above keep each reviewable; none changes payroll.
- **Performance** at thousands of employees: snapshots and indexes are planned (A7, A8) and the existing 3,000-person payroll test is the benchmark.
- **Misleading cause and effect.** HR-investment comparisons will display figures side by side and say they show **no proof of cause**.

## 8. What I will not do

Invent a metric for missing data; attribute a business result to an HR initiative; show named survey answers; change payroll, finance or CRM behaviour; deploy anything.
