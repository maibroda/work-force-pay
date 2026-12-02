# Explain-back note: HR analytics piece A1, the executive dashboard

Piece A1 of `hr-analytics-plan.md`, on your choices of 2026-12-03. A new page, **Analytics > Executive dashboard**, shows four figures for a month: **headcount, staff turnover, workforce cost and invoiced revenue**. It uses only data the system already holds. **It changes no pay figure, no setting and no record, and needs no migration.** One shared rule changed on your decision: retirement is now voluntary (see "The one rule that changed").

## What it does, step by step

1. **You pick a month** (it opens on the last complete month, because the current month has no final payroll yet).
2. **Headcount** = employees on the register on the month's last day, counting **permanent, fixed-term, probation and casual**. **Consultants and interns** are shown as a separate line and are not counted. An employee with **no contract on file** has no known type: counted, and flagged. A person is counted up to the day before their exit date, exactly as in the Attrition report.
3. **Turnover** = leavers in the month ÷ average headcount × 100, where average headcount = (opening + closing) ÷ 2, opening being the day before the month starts. Leavers are **approved exits of direct employees** with a last working day in the month. The card also shows voluntary, involuntary, end of contract or death, the average headcount and the annualised rate. **Lower is better.**
4. **Workforce cost** = the stored employer cost of the month's **approved, locked or paid** payrolls, regular and supplementary: earnings plus employer pension plus the employer add-ons already stored (ITF, NSITF, NHF medical and the like). Never employee deductions or net pay. **A draft, a payroll awaiting approval or a superseded one is never counted.** A month with no approved payroll shows **"Not available: no approved payroll for this month"** and no number. Cost per head divides it by the average headcount, rounded half up once.
5. **Invoiced revenue** = the subtotal, **excluding VAT**, of invoices dated in the month that are issued, partly paid or paid. Drafts, invoices waiting for approval and cancelled ones are not counted. A company that has never issued an invoice sees "not available", not a zero.
6. **Every card** shows its definition (formula, source, what it is divided by, what makes it unreliable), the previous month, the change and percentage, the last six months, and **"No target set"**. The status says only **better, worse, unchanged or changed compared with the previous month** (never "on target": there are no targets yet, they come with piece A7). If the earlier month was zero there is no percentage, never infinity.
7. **Data-quality warnings** sit on the card and are gathered under it: people with no contract (type unknown), people marked as gone but with no exit date (counted in no month), leavers with no exit reason, exits still waiting for approval (not counted), a payroll approved but not yet locked, drafts among the invoices, and the standing note that **outsourced staff cannot be separated** (the system has no flag for them).
8. **A reconciliation block** shows the Attrition report's all-employees figures next to the dashboard's direct-employee figures, so the two can be explained to anyone who asks.

## The one rule that changed

**Retirement is now a voluntary exit** (before, only resignation was). Termination and absconding stay involuntary; end of contract and death stay separate. There is **one** rule for this (`exitNature`), used by the Attrition report and the dashboard, so they cannot disagree. The Attrition report's voluntary and involuntary figures will therefore move for any period that contains a retirement. The test that pinned the old rule was changed on your decision, with the reason written beside it.

## What it does NOT do

- **No target, no "on track", no cause.** It reports what happened, not why. A test fails if the wording ever says "caused", "on target" or "on track".
- **No invented figure.** Missing data gives "not available" with the reason.
- **No person is named.** Everything is a count or a total; a test checks no name or number appears.
- **No snapshot yet.** Figures are worked out from the records as they stand now, so a figure for a past month can change if a record is corrected later. Saved month-end snapshots come with piece A7.
- **Nothing outside the plan:** no absenteeism, no cost by department, no export. Those are later pieces.

## Where each rule comes from

Your four choices of 2026-12-03 (headcount counting; retirement voluntary; targets deferred; cost from approved, locked or paid payrolls only); `hr-analytics-plan.md` section 5 (definitions); the Attrition report (register, exits, turnover rate); the payroll run's stored employer cost; the client invoice's stored subtotal.

## Worked example (invented)

October 2026. At 30 September there were 7 direct employees; during October one resigned and one retired; at 31 October there were 5. Average headcount = (7 + 5) ÷ 2 = 6. Turnover = 2 ÷ 6 = **33.3%** (voluntary 2), against 0% in September: **worse** (lower is better), no percentage change because September was zero. The annualised rate is 33.3% × 365 ÷ 31 = 392.5%. A regular payroll of ₦1,000,000.50 (approved, not yet locked) plus a paid supplementary payroll of ₦50,000.25 gives a cost of **₦1,050,000.75**, with a warning that it is not final; per head ₦1,050,000.75 ÷ 6 = ₦175,000.125, shown as **₦175,000.13**. A draft payroll of ₦999,999 in the same month is ignored. A consultant also left that month: the Attrition report shows 3 leavers, the dashboard 2, and the reconciliation block says why.

## What could go wrong, and what I assumed

- **Headcount differs from the Attrition report** by design (consultants and interns). The reconciliation block is the answer to "why two numbers".
- **Leaver type:** a leaver's type is the contract in force on their last working day, or the day before when the contract ended with the job. A leaver with no contract is counted as direct and the headcount warning covers them.
- **"Issued" invoices only:** a submitted invoice waiting for approval is not revenue yet. Say if you want it counted.
- **Cost month = the payroll period's month**, not the pay date.
- **Supplementary payrolls** are added to the month of their period.
- **Today's records, not a snapshot:** see above.

## Which tests prove it

`tests/unit/hr-metrics.test.ts` (written first): the registry's definitions in words, which way is better, no cause or target wording, months, the type on a date, headcount rules, the comparison rules. `tests/unit/attrition.test.ts`: the changed exit rule. `tests/integration/executive-dashboard.test.ts` (15 checks, invented data): who may open it; the headcount, turnover, cost and revenue figures with exact amounts; drafts, superseded runs and cancelled invoices left out; not-available months; every warning; reconciliation with the real Attrition report; another company's figures never shown; no name in the result.

## Migration and rollback

**None.** No table or column changed. New: one pure library, one service, one page and its navigation entry. To undo, remove the page entry; the shared exit rule reverts by one line.

## Legal and policy dependencies

None. Turnover and cost are management figures, not statutory ones.
