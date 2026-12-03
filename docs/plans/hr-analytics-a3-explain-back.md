# Explain-back note: HR analytics piece A3, turnover and retention (new-hire retention, leavers, people who moved)

Piece A3 of `hr-analytics-plan.md`, on your four choices of 2026-12-03. **It changes no pay figure, no record and no migration: it only reads.** It gives HR one page, Analytics > Turnover and retention, that needs the same right as the other analytics pages (`analytics.view`). It shows **counts only: no name, no employee number, no individual figure.**

## What it does, step by step

1. **Who is counted (your choice 1).** Direct employees only: permanent, fixed-term, probation and casual, by the contract in force **on the day they started**. Consultants and interns are left out and the page says how many. A hire with **no contract on file** is counted as direct **and flagged** ("type unknown").
2. **Cohorts by start month (your choice 2).** The twelve start months ending at the month chosen (it opens on the current month), plus an **overall row**.
3. **The marks.** For each cohort, how many were still employed **30, 60, 90, 180 and 365 days after their own start date.** A person is **gone ON their exit date** (the rule the Attrition report and the dashboard headcount already use): someone who left exactly on the mark day counts as having left by it.
4. **A mark is shown only when everyone in the cohort has reached it.** The test is the last day of the start month plus the mark: for the March cohort and the 30-day mark that is 30 April. Until then the cell says **"not yet"**, never a zero, so a young cohort is never made to look good or bad for people who have not had time to leave.
5. **Small cohorts (your choice 3).** A cohort of **fewer than five hires** shows "x of y still employed" and **no percentage**. The **overall row is always shown**, with a percentage, even when every single cohort is small. It adds up only the cohorts that have reached each mark, so the longer marks rest on the older cohorts.
6. **The percentage** is still employed divided by (still employed + left), to one decimal, **rounded half up** from whole numbers (no floating point).
7. **Unknown outcomes are never guessed.** Someone whose status says they left but who has **no exit date** is counted as neither retained nor left, shown as "unknown" beside the figure, and warned about. Someone whose exit date is **before** their start date is counted as having left, and warned about.
8. **Left, and moved, by month (your choice 4).** For the same twelve months: **leavers** (direct employees whose exit was **approved**, by last working day; the leaver's type is worked out by the dashboard's own rule, now one shared function so the two cannot disagree) and **moved, not left**: approved **permanent, client and location transfers**, by effective date. Temporary transfers, reliefs, replacements, shift changes, and anything pending are **not** counted. It counts **moves, not people**: someone who moved twice counts twice.
9. **A transfer is never an exit.** Approving a movement only creates a new deployment; it never touches the employee's status, exit date or exit records. A test approves a real location transfer and proves all three are unchanged, the Attrition report's leavers and headcount are unchanged, the hire is still retained, and only "moved" goes up by one.

## Where each rule comes from

Your four choices of 2026-12-03; "gone on the exit date" and the voluntary/involuntary rule from the Attrition report (retirement voluntary, your decision of 2026-12-03 under A1); the minimum of five from the survey and welfare summaries (one shared number, `MIN_GROUP`); `approveMovement` for what a movement does.

## Worked example (invented)

March 2026 cohort: **six** direct hires, all started 10 March. Leavers on 30 March, 9 May, 18 June and 7 August; two still employed. **30 days (9 April):** 5 of 6 still employed = **83.3%**. **60 days (9 May):** the person who left on 9 May is gone on the mark day: 4 of 6 = **66.7%**. **90 days (8 June):** 4 of 6 = **66.7%**. **180 days (6 September):** 2 of 6 = **33.3%**. **365 days:** **"not yet"** (the last possible starter, 31 March, reaches 365 days on 31 March 2027). A July cohort of **two** hires with one leaver shows "1 of 2" and **no percentage**.

## What could go wrong, and what I assumed

- **The 365-day column is empty on the default view.** Twelve start months ending this month never include a cohort old enough for 365 days. You can move "last start month shown" back to see it. **I kept twelve, as you chose; I suggest widening to 24 start months. Your call.**
- **No colours or targets.** Your choice 3 said small cohorts show no percentage "or colour", which assumes colours for the others. Colouring needs a threshold (what is a good 90-day retention?) and **I will not invent one**; there is none until you set targets. Tell me the thresholds if you want colours.
- **The contract type is the one in force on the start date** (not today's). A hire who started as a probationer and is now permanent is a direct employee throughout. A person hired and moved to consultant later still counts as direct for this table.
- **Rehires** do not exist in the system (there is only an "eligible for rehire" flag), so a person who returns is not a second hire.
- **Exit dates come from the employee record**, which an approved exit fills in. A leaver whose exit was approved but whose record was edited by hand could differ from the exit table; the page reports the "marked as gone with no exit date" case but cannot see every inconsistency.
- **Same-day state.** Everything is computed from the records as they stand now, not from saved month-end snapshots (a later piece).
- **Existing page touched.** The Attrition page's label said "Voluntary (resignations)"; since A1 retirement is voluntary too, so it now says "resignation or retirement", and it shows a warning with the count when leavers have no reason recorded.

## Which tests prove it

`tests/unit/hire-retention.test.ts` (12, written first, seen failing): the marks, "gone on the exit date", the half-up percentage, the "not yet" rule, the under-five rule, unknown outcomes, exclusions, the overall row. `tests/unit/hr-metrics.test.ts`: the shared leaver-type rule. `tests/integration/hire-retention.test.ts` (13): the access rule for every role, the month checks, the exact March, May, July and October cohorts above, the overall row, left and moved by month (including every movement type that must **not** count), the transfer proof, one company never seeing another's figures, and "no name or number anywhere in the result".
