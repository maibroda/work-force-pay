# Explain-back note: HR analytics piece A4, recruitment (time to fill, time to hire, cost per hire, acceptance rate, funnel, ageing, targets)

Piece A4 of `hr-analytics-plan.md`, on your four choices of 2026-12-03. **It changes no pay figure and no existing record.** It adds one date to an offer, a place to record recruitment costs, a place to keep targets, and one page, Analytics > Recruitment. **One migration** (additive, with `down.sql`). The page shows **counts, durations and totals only: no candidate, no requisition number, no cost note.**

## What it does, step by step

1. **An "accepted on" day on every offer (your choice 2).** When HR records that a candidate accepted, it asks for the day they said yes (blank means today). It can **never be in the future or before the offer was sent**, and only an acceptance has one. The moment HR typed it in is still kept separately. **Offers already accepted are given, as their day, the day their answer was recorded** (the only date the system has): that is the one change to stored data, and it only fills the new column.
2. **Time to fill (your choice 1):** for each offer accepted in the month, the days from the day its **requisition was approved** to the **accepted-on day**. **Time to hire:** the days from the day the **candidate applied** to the accepted-on day. Each is shown as an **average** (one decimal, rounded half up from whole days) with the **median** beside it and the number of offers. An offer belongs to the month it was accepted.
3. **Recruitment cost lines (your choice 3).** HR adds a **cash cost against a requisition**: agency fee, job advert or board, assessment or test, background or vetting check, referral bonus, travel or relocation, other; an amount to the kobo, a date (not in the future), an optional note of up to 200 characters. A line is **voided with a reason, never deleted**; the audit log keeps ids, the category, the amount and the day, **never the note or the reason**. **Staff time and salaries are not counted.**
4. **Cost per hire:** the cost lines dated in the month, added exactly in kobo, divided by the number of people hired who **start work in the month** (internal moves are not hires), rounded **half up to the kobo once**. A month with **no cost recorded** shows **no figure, not zero** (the costs may simply not have been entered); a month with cost but **no hire** shows the cost and no figure.
5. **Offer acceptance rate:** accepted divided by (accepted plus declined), for the answers given in the month, one decimal. Withdrawn, expired and unanswered offers are not counted.
6. **The funnel:** the candidates who applied in the six months to the month chosen, at the furthest step their records show: **applied, interviewed, offer sent, offer accepted, hired.** A step never has more people than the one before. Also **applicants and hires by source**.
7. **Ageing, as of today:** approved requisitions still open, in bands of 0-30, 31-60, 61-90 and over 90 days from the day they were approved, and how many are **past their target start date**; and candidates in the pipeline, in the same bands, from their last change of stage.
8. **Targets (your choice 4).** One target per metric, **effective from a day**, every one kept as history (never edited or deleted); to change one, set a new one from a later day. A month's figure is compared with the target **in force on its last day** and the page says only **"meets" or "misses"**, never why. Setting a target needs a **new right, `metric.target.manage`: the HR administrator and the company administrators** (the super administrator too); everyone else can see the targets but not change them. A4 uses targets for the four recruitment metrics only.

## Where each rule comes from

Your four choices of 2026-12-03 (both time figures, to offer accepted; an "accepted on" day HR can set; cash costs on a requisition; a generic target table wired to recruitment now); the metric definitions are written once in `src/lib/recruitment-metrics.ts` and **shown with every number** (formula, source, what it is divided by, what makes it unreliable); money rounding is the shared `money-exact` rule; "better or worse than the previous month" is the same comparison as the Executive dashboard.

## Worked example (invented)

October: **requisition R1** approved 1 Aug; the candidate **applied 20 Aug**; the offer was **accepted 8 Oct**. Time to fill 68 days, time to hire 49 days. **R2** approved 15 Sep, accepted 14 Oct (an old record: the day its answer was recorded): 29 and 24 days. **Time to fill for October = (68 + 29) / 2 = 48.5 days** (median 48.5); **time to hire = (49 + 24) / 2 = 36.5**. Cost lines in October: agency fee 150,000.50 + advert 25,000.25 + vetting 4,000.00 = **179,000.75** (a 999,999.00 line voided that month is not counted). Two people start in October: 179,000.75 / 2 = 89,500.375 kobo-rounded **half up = 89,500.38 per hire**. With a cost-per-hire target of 100,000 it **meets** it; with a time-to-fill target of 45 it **misses**; and a 60-day target that starts on 1 November does not apply to October. Acceptances: two accepted, one declined = **66.7%**.

## What could go wrong, and what I assumed

- **Cost per hire is the month's cost over the month's hires, not each requisition's own cost over its own hires.** A cost can fall in a different month from the hire it was spent on, so a single month can look very high or very low; the six-month trend smooths it. It is the common simple definition; say if you want it by requisition instead.
- **The funnel is inferred.** The system overwrites a candidate's stage and keeps no history, so a step is shown from an interview, an offer, an accepted offer or the stage now. A candidate moved to "screening" or "assessment" and then rejected cannot be shown at those steps, which is why the funnel has no screening or assessment step. Keeping a real stage history (from now on) would need another table: your call.
- **Offers accepted before this change** use the day the answer was recorded and are flagged on the page.
- **A duration that comes out negative or has a missing date** is left out and flagged, never shown.
- **Averages of a few offers are shown with the count** and no minimum: nothing here is a personal figure, but one offer is one offer.
- **Internal applicants are counted** in the funnel and by source (as "Internal"), never named.
- **Cost lines can be added to a requisition in any status** (a bill can arrive after it closes). They can be added only by people who may manage HR.
- **A target has no colour or alarm**; there is no alert yet (piece A7).
- **The cost-lines migration is destructive to reverse** once used: `down.sql` deletes every cost line and target and the accepted-on day (the recorded moment stays). Documented in the file.
- **Not checked in a browser yet.**

## Which tests prove it

`tests/unit/recruitment-metrics.test.ts` (20, written first, seen failing): the definitions, the day arithmetic, averages and medians (half up, nothing to measure gives no figure, negatives left out), the acceptance rate, cost per hire in kobo (a half kobo rounds up), "meets" and "misses" in both directions, the target in force on a day, the funnel never widening, the ageing bands. `tests/integration/recruitment-analytics.test.ts` (26): the access rule for every role, the exact October figures above, the funnel and sources, ageing, targets (including the history and who may set one), cost-line rules (amounts, categories, dates, voiding, the audit log without the note), the accepted-on day (never future, never before the offer was sent), one company never seeing another's, and "no name or number anywhere in the result". The migration was round-tripped on a throwaway database with data in it.
