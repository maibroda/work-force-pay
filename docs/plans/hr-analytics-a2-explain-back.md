# Explain-back note: HR analytics piece A2, engagement (eNPS, state and site breakdowns, action tracker)

Piece A2 of `hr-analytics-plan.md`, on your choices of 2026-12-03. **It changes no pay figure.** It touches the engagement survey module, whose promise to employees is that **an answer cannot be tied to a person**, so this note is the explain-back for that promise. **One migration** (additive, with `down.sql`).

## What it does, step by step

1. **A 0 to 10 "would you recommend working here" question** (a new question kind). Employees pick a score from 10 down to 0 (only the two ends are described: 10 "Extremely likely", 0 "Not at all likely"). A 1 to 5 statement still takes 1 to 5 only; the new question takes a whole number from 0 to 10 only, and 0 is a valid score.
2. **eNPS, your definition:** 9 or 10 are **promoters**, 7 or 8 **passives**, 0 to 6 **detractors**. **eNPS = % promoters minus % detractors**, a whole number from -100 to +100, **rounded half up (towards the higher number)** from the exact counts (no floating point). **Shown only from five answers**; below that: no count, no split, no eNPS.
3. **Two more breakdowns: state of residence and deployed client site**, in addition to role and department. **Still ONE per survey**, chosen when the survey is created and fixed (the rule you set on 2026-11-17 after we measured that two views let a reader subtract one from the other and recover a hidden group of five).
4. **The state and the site are those on the day the survey was opened.** Each invitation records the employee's state of residence and the client site they were deployed to *at that moment*; a later move changes nothing in the results. (An employee with no state, or not deployed, is counted in the "no group" bucket, never shown on its own.)
5. **Every group rule is unchanged and applies to the new breakdowns:** a group is shown on its own only with **ten or more invited and five answers**; smaller groups are combined into one "other" row (shown only if large enough); and the rule that hides a second group so a hidden one cannot be found by subtraction. A state or site that is not shown on its own is **never named** in the results. The eNPS of a group follows the same rules.
6. **What is stored on an answer follows the choice:** the state **only** for a state survey, the site **only** for a site survey, never two, and only when ten or more were invited in that group (otherwise nothing is stored).
7. **An action tracker** for each survey: a title, an **owner** (a staff user of the company), a **due day**, a status (**planned, in progress, done, dropped**) and a written **outcome**, which is **required once an action is done or dropped**. An action shows as **overdue** when its day has passed and it is neither done nor dropped. **Only people who may manage surveys can read or change it** (the HR administrator and a delegated officer with the Surveys function); employees never see it, and the existing "what the company is doing about it" note is unchanged. An action points at the survey only, never at an answer, a comment or a person who answered. **Every change is audited with ids and the status, never the title, the outcome or the owner's name.**

## What is NOT built (and why)

- **Dimension tags for the 14 indicators.** The list of 14 is not written anywhere in the repository and I will not invent it. You said you will send it; the tags (and results per tag) come in a follow-up once I have it. No column for them was added now.
- **Several breakdowns at once** (your choice: one per survey). **A branch breakdown** (employees are not linked to a branch; site and state were chosen instead).
- **No eNPS card on the Executive dashboard yet** (A2 does not ask for it; the dashboard's card list is a later decision).

## Where each rule comes from

Your four choices of 2026-12-03 (state and site, one per survey; the 14 indicators to follow; standard eNPS; action tracker for HR only); the survey anonymity rules you approved on 2026-11-14 and 2026-11-17 (nothing below five; ten invited for a group; one breakdown per survey; complementary suppression), which are reused unchanged; `hr-analytics-plan.md` section 5, item 7 (minimum group size 5).

## Worked example (invented)

"Working here, November": 30 invited, broken down by **state**. Lagos 15 invited (9 promoters, 3 passives, 3 detractors), Ogun 7, Kano 5, 3 with no state. **Overall:** 16 promoters, 6 passives, 8 detractors of 30: (16 - 8) / 30 = 26.67, shown as **eNPS 27**. **Lagos** has ten or more invited and five answers, so it is shown on its own: (9 - 3) / 15 = **eNPS 40**. Ogun (7) and Kano (5) are below ten invited, so they are combined with the 3 who have no state into **"other states combined": 15 people, 7 promoters, 3 passives, 5 detractors, (7 - 5) / 15 = 13.3, shown as eNPS 13**. Ogun and Kano are **not named anywhere**. The same survey broken down by **site** shows Alpha Site (12 invited, all Lagos, eNPS 75) and the other 18 combined: (7 - 8) / 18 = -5.6, shown as **eNPS -6** (a negative half rounds up, towards the higher number).

## What could go wrong, and what I assumed

- **Comparing two surveys.** One breakdown per survey stops two views of the *same* survey being subtracted. Running two surveys for the same people, one by state and one by site, and comparing them is a separate risk that I have **not** measured; the cost of "one per survey" is that this is HR's choice to make.
- **The state is the text in the employee's record.** "Lagos" and "lagos" would be two groups; I trim spaces but do not normalise the spelling. (A fixed list of states would fix it.)
- **The invitation record now holds two more attributes** (state and site) next to the role and department it already holds. It is still not linked to any answer, and the same rule applies; a person with direct database access sees slightly more about who was invited, not what they answered.
- **Employees with no state or no deployment** can never be shown separately; they fall into the combined bucket.
- **A survey made before this change** keeps its role or department breakdown and has no eNPS question; a result already kept after the raw answers were deleted has none of the new fields and shows without them.
- **The owner of an action** can be any active staff user of the company (not an employee using self-service, not a client user). I assumed an action's owner does not need to be an HR user.
- **I assumed** an action can be added to any survey that is not a draft (open or closed), and its status can move in any direction (for example reopening a done action keeps its old outcome text until you change it).
- **One existing guard test changed on your decision.** `tests/integration/survey-anonymity.test.ts` and `tests/integration/survey.test.ts` pin the exact columns of a stored response ("a new column would be a decision about anonymity"). I added `stateCode` and `siteId` to the two lists, with your decision written beside them. Nothing that names a person, a user or a time was added.

## Which tests prove it

`tests/unit/survey-enps.test.ts` (12, written first): the 0 to 10 scale and the three classes, the eNPS arithmetic including the half-up rounding (-12.5 gives -12, 31.25 gives 31, 16.67 gives 17), nothing below five, invalid scores ignored, the list of breakdowns, the action statuses, the outcome rule and the overdue rule. `tests/integration/survey-engagement-a2.test.ts` (22, written before the service): the four accepted breakdowns and the refusals; scores 0 to 10 only; the eNPS for the whole survey; nothing below five; the state breakdown (Lagos alone, the rest combined, Ogun and Kano never named, no role, department or site figures); the site breakdown; **what is stored on an answer** (the state only, the site only, only for groups of ten or more); the snapshot at invitation; the kept result after the retention period; and the action tracker (who may use it, the owner and day checks, the outcome rule, overdue, the audit log without titles or names, never shown to employees, one company never sees another's). The existing survey suites (survey, anonymity, breakdown, hardening, unit) pass.

## Migration and rollback

`20270117090000_survey_engagement_a2`: two new values on existing types (the question kind NPS; the breakdowns STATE and SITE), four nullable columns (`stateCode` and `siteId` on the invitation and on the response), one new type and one new table (`SurveyAction`). Nothing already stored is changed. **Round-tripped on a throwaway database with data in it:** after all migrations the schema matched exactly; with a state survey, a site survey, an eNPS question and answer and an action in place, `down.sql` removed them and kept the ordinary questions and answers and the old survey; re-applying the migration matched the schema exactly again. **`down.sql` is destructive once used:** every action and every 0 to 10 question and its answers are lost, and state and site surveys go back to role. Run it only on a database being rolled back as a whole, after a backup. (I did not compare the database after `down.sql` against one built without the migration, only checked the facts above and the clean re-apply.)

## Legal and policy dependencies

None for the figures. Free-text comments, retention and the survey anonymity promise are unchanged; the questions about them left to an adviser (legal governance, P7) are unaffected.
