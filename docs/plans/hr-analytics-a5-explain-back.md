# Explain-back note: HR analytics piece A5, productivity (post coverage, attendance, absenteeism, overtime, revenue per employee and per deployed operative)

Piece A5 of `hr-analytics-plan.md`, on your four choices of 2026-12-03. **It changes no pay figure, no record and no table: there is no migration.** (The plan expected one; it is not needed, because everything A5 shows is already recorded.) It adds one page, Analytics > Productivity, and extends the A4 target table to five of its figures. The page shows **counts, hours and totals only: no person, site or client is named.**

## What it does, step by step

1. **Absenteeism (your choice 1):** days marked **absent** divided by **scheduled days**, times 100, to one decimal rounded half up. A scheduled day is one marked **present, late, absent or on approved leave**; a day **off** and a **suspension** are not scheduled. Approved leave is therefore not absence. **Attendance rate** is the other side of it: (present + late) over scheduled days (my assumption: late counts as attended).
2. **Absent days inside an approved sick spell (your choice 1).** The page can say how many of the absent days fall inside an **approved** sick spell of the same person. Sickness is special-category data, so this is shown **only to people who may read sickness records** (the company administrators and the super administrator). Everyone else sees "Not shown: it needs the right to see sickness records". The read is **logged exactly like any other sickness read (G5): by a reference and a count of spells, never by a person**, and it is **not looked up at all** in a month with no absent day. It returns a number only. The code lives in the sickness service, so the guard test over who may touch the sickness table is unchanged.
3. **Post coverage (your choice 2):** for each **site and day** on which someone was marked present, late or absent there, the operatives **present or late, capped at the site's approved strength**, over the **approved strength**. The month adds covered over required across sites and days. **Extra people on one day do not make up for a short day.** A site with **no approved strength** is left out and counted on the card. **Shift fulfilment** is shown as **not available**, with the reason: a site has one approved strength, not one per shift.
4. **Overtime hours (your choice 3):** the hours on overtime records that are **approved or processed** and dated in the month (the same statuses Location analytics uses), added **exactly in hundredths of an hour**. Shown as total hours and as **hours per deployed operative**, over the average of the number of employees with an active deployment on the day before the month and on its last day. Records still **pending** are not counted and the card says how many. Overtime has **no target**: more or less of it is not better or worse by itself.
5. **Two revenue figures (your choice 4), company-wide, all contracts:** the month's **invoiced revenue** (issued, partly paid and paid invoices, **before VAT**, by invoice date: the same rule as the Executive dashboard, now one shared function) divided by (a) the **average direct headcount** and (b) the **average number of employees with an active deployment**, each being (opening + closing) / 2, with opening the day before the month and closing its last day. In whole kobo, **rounded half up once**.
6. **Targets.** Post coverage, attendance, absenteeism and the two revenue figures can have a target through the same A4 table (right `metric.target.manage`); a month is compared with the target in force on its last day, and the page says only "meets" or "misses". Overtime and shift fulfilment cannot be given one.
7. **A figure with nothing to measure is "not available", with the reason, never zero** (no scheduled day, no invoice, nobody deployed, no overtime record).

## Where each rule comes from

Your four choices of 2026-12-03. The written definition of every figure (formula, source, what it is divided by, what makes it unreliable) is in `src/lib/productivity-metrics.ts` and **shown with every number**. Headcount, months, the "better or worse" comparison and the targets are the Executive dashboard's and A4's own functions; money rounding is the shared `money-exact` rule.

## Worked example (invented; it is the test's data)

October 2026, five people deployed at three sites (A approved 3, B approved 2, N no strength).
- **Register:** present 8, late 1, absent 3, leave 1 = **13 scheduled** (one day off and one suspension are left out). **Absenteeism 3 / 13 = 23.1%** (September: 2 / 8 = 25.0%, so better). Attendance 9 / 13 = 69.2%.
- **Coverage:** site A on the 5th 3 of 3, on the 6th 1 of 3; site B on the 5th 1 of 2, on the 12th three present but capped: 2 of 2. **Covered 7 of 10 = 70.0%**; site N has no approved strength, so it is left out and counted. (September 83.3%: worse.)
- **Sickness:** one of the three absent days is inside an approved spell: a company administrator sees "1"; a finance user sees "Not shown".
- **Overtime:** 2.50 + 1.25 + 0.10 = **3.85 hours** (a 5-hour record still pending and a 3-hour rejected one are not counted). Deployed on 30 Sep: 4; on 31 Oct: 4; average 4: 3.85 / 4 = 0.9625 = **0.96 hours each**.
- **Revenue:** 1,000,000.00 + 250,000.50 = **1,250,000.50** (a draft and a cancelled invoice are not counted). Direct headcount 4 on 30 Sep, 5 on 31 Oct (the consultant is not counted): average 4.5: 125,000,050 kobo x 2 / 9 = 27,777,788.9 kobo = **27,777,789 = 277,777.89 per employee**. Per deployed operative: 125,000,050 x 2 / 8 = 31,250,012.5 kobo, half up = **31,250,013 = 312,500.13**.

## What could go wrong, and what I assumed

- **Approved strength has no history.** An old month is measured against today's strength, and the card says so.
- **Coverage counts only days someone was marked present, late or absent at the site.** A day with nobody recorded is neither covered nor uncovered; if attendance is entered late or not at all, coverage looks better than it is.
- **A site with no approved strength is invisible to coverage** (it is counted, not measured). Several sites with no strength make the figure less representative.
- **Late counts as attended** (my assumption); say if it should not.
- **A consultant or intern with an active deployment counts as a deployed operative** (the headcount figure excludes them, the deployed figure does not). Say if they should be left out of both.
- **Revenue is by invoice date, not by the month the work was done**, so a late invoice moves a month's figure.
- **A month with no overtime record shows "not available"**, not zero: records may simply not have been entered.
- **Existing Location analytics shows a different attendance percentage.** It counts days off and leave in its denominator and rounds with floating point, so it will not match this page. I left it alone (scope); your call.
- **Not checked in a browser yet.**

## Which tests prove it

`tests/unit/productivity-metrics.test.ts` (31, written first and seen failing): the definitions, half-up percentages, which statuses are scheduled, coverage with the cap and the sites left out, overtime in exact hundredths, revenue per head in kobo (a half kobo rounds up), the shared revenue rule, and the sick-spell overlap. `tests/integration/productivity.test.ts` (25): the access rule for every role, the exact October and September figures above, the sickness figure shown only to those who may read sickness and logged by reference and count (no person in the log), no sickness read in a month with no absence, pending and rejected overtime left out, no target for overtime or shift fulfilment, targets that start after the month not applying, agreement with the Executive dashboard's revenue, "not available" reasons, and no person, site or client name anywhere in the result and nothing from another company.
