# Plan: a warning in the pay run for people paid below the statutory minimum wage

**Status: plan only. Nothing is built.** The founder accepted all four recommendations on 2026-12-17 (section 9); the build still waits for a separate "go". Written 2026-12-17, after slice 1b-C (the verified-settings gate, PR #386) went live. It is the "later slice" named in `docs/plans/minimum-wage-verified-gate.md` (question 6) and in `docs/plans/minimum-wage-gate-1b-c.md` ("a pay-run warning for pay below the floor is a later slice").

## 1. What it does, in plain words

When a regular payroll is calculated, the run checks each person against the statutory minimum wage the company holds. If a person's pay is **below** the floor, the run records a **warning** against that person: who, what pay was counted, what the floor is, how far below, and which version of the rule it came from. That is all it does.

- It **never changes pay**. No figure in the calculation moves; the warning is written beside the result, like the existing hourly minimum-pay warning (H13).
- It **never blocks** calculating, submitting, approving or locking. (The decisions in force: no blocking exception at run approval, no bypass.) The only block on the minimum wage remains the verified-settings gate.
- It uses the floor from the company's own **verified rule** (data, never code: CLAUDE.md rule 3). No figure appears in the code.

## 2. What exists today (read before writing)

- **The pure floor code is already written and tested** in `src/lib/minimum-wage.ts`: `floorFor(rule, {state, category})` (state amount if the site's state has one, else national; and whether the person's category is covered), `countedPayKobo(components, counted)` (whole gross when no components are listed, else only the listed ones), `isBelowFloor(pay, floor)` (strictly below: pay equal to the floor is not below). Nothing in payroll calls them yet.
- **The company's rule in force** is read by `minimumWageRuleInForce(db, orgId, date)` and turned into the pure shape by `minimumWageRuleToInput` (`src/server/services/minimum-wage-rules.ts`). The gate already uses the same rule on the period's end date.
- **The run records per-person findings** as `PayrollValidationIssue` rows (category, severity, code, message, employee). No schema change is needed. The nearest precedent is the hourly minimum-pay warning (`src/lib/payroll/hourly-minimum.ts`, called in `payroll.ts` inside the per-person loop): a `WARNING`, pay unchanged, no explanation required, no figure built in.
- **What a warning does today.** A `WARNING` with no `requiresExplanation` does not stop submitting. If the company reviews payrolls, a review that passes with any finding still open needs a written note (the founder's rule of 2026-12-13, `reviewCommentProblem`). A finding can be overridden by someone other than the preparer, with a written reason and an audit entry (`overrideIssue`). All of this is reused as it is.
- **Where a person's state comes from.** Each work site (`Beat`) has a `state`. The engine's per-site segments carry the site, and the holiday-pay code already reads site states the same way. A person with no site (pay-rate only, back office) has no state and gets the national floor, as `floorFor` already does.
- **The engine returns** `monthlyGross` (the person's operative monthly rate, before days are counted), `earnedGross` (after days worked), the earned `components`, and per-site `segments` that carry the rate and the pay structure.
- **The demo.** Demo staff earn 150,000 or more a month, so the seeded demo run will raise no new warning against the 70,000 floor.

## 3. Design

1. **Pure code first.** New `src/lib/payroll/minimum-wage-check.ts` (no database, no framework, exact kobo, no float): given a person's counted pay, the floor, and a few facts for the sentence, returns a finding or `null`. Same shape as `minimumPayFinding`: `severity: "WARNING"`, category `SALARY`, a new code `BELOW_MINIMUM_WAGE`.
2. **A small service file** `src/server/services/minimum-wage-pay-check.ts` loads, once per calculation, the company's rule in force on the period's end date and the sites' states, and hands back a function `(person, result) => finding | null`. `payroll.ts` gets a few lines: build it before the per-person loop, call it after each person's result is final, push the finding. Keeping the logic out of `payroll.ts` keeps its diff small.
3. **When it runs.** Only on a **regular** calculation, and only when the company's `minimumWageApplies` is on and it holds a rule in force on the period's end date. Not on supplementary or adjustments-only runs (they pay part of a month by design, so a comparison would be noise). A switched-off company gets no warning, matching the gate.
4. **What is compared (recommended, question 1):** the person's **full-month rate**, not what they earned this month. A person who joined on the 20th, was absent unpaid, or left mid-month has a low earned figure that says nothing about whether their rate is lawful, so comparing earned pay would raise false alarms every month. For the default rule (no components listed) the full-month rate is exactly the engine's `monthlyGross`, so the engine is not touched. When the adviser lists the components that count, the service computes the full-month amounts with the engine's own exported pure function (`computeComponentsExact`, factor 1, the same overrides the engine used) from the site's rate and pay structure, and sums only the listed components with `countedPayKobo`. **The engine itself is not changed** (see risks for why: its characterization test fixes the exact set of fields in every result).
5. **Which floor (recommended, question 2):** the person's rate is checked against the **highest floor among the sites they were paid at this month**, so nobody is missed; the message names the site and state the floor came from. A category the rule does not cover is skipped (the rule's category list; empty means everyone).
6. **Who is skipped (recommended, question 3):** people paid only by the hour (the founder's H13 warning already covers them) and people with no pay this month.
7. **The sentence.** For example: "EMP-000012 A Person: monthly pay of NGN 60,000.00 counts towards the minimum wage, which is NGN 70,000.00 in Lagos (statutory minimum wage v2024.1). That is NGN 10,000.00 below. This is a warning only: the pay is not changed. Exemptions the rule lists: ..." Amounts are formatted from whole kobo with the existing `naira()` helper. The rule's free-text exemptions note, if any, is shown so the reader can judge an exemption the machine cannot.
8. **An unverified rule** (only possible for companies the gate does not stop: clients still being onboarded, and companies that are not a bureau's clients): warn anyway, and add "This figure has not been verified." using the same shared verdict as the gate (question 4).
9. **Recalculation** replaces the run's findings as it does today, so a recalculated run never carries duplicates.
10. **Per-person lines, not a summary.** One finding per person, linked to the person, like the other warnings. No names or figures go into the audit log; the finding is a row on the run, as every finding is.

## 4. What it does NOT do

No change to pay, tax, pension, employer cost or bank files; no change to the payroll engine; no migration; no new permission; no block and no bypass; no pre-check entry (the People check is figure-free and this finding depends on figures); no warning on import or onboarding (that is the separate 3b-3 piece); no machine reading of exemptions; no per-state exceptions beyond the rule's own state amounts.

## 5. Consequences

- A company whose people really are paid under the floor will see warnings on its next calculation and, if it reviews payrolls, will have to write a note to pass the review with them open. That is the intent.
- Counts of warnings on a run can rise for companies holding a rule. The seeded demo is unaffected (all salaries are at or above 150,000). I will confirm by running the full suite and by a test that reads every seeded run.

## 6. Tests (written first, shown failing)

- **Pure (unit):** below the floor gives a warning; exactly at the floor gives none; one kobo below gives one; the shortfall is exact in kobo; a state amount replaces the national one; a category the rule does not cover is skipped; whole gross counts when no components are listed, only the listed ones otherwise; no float in the file; the sentence names the rule version and the state.
- **Integration (real run):** a person below the floor gets a `WARNING` and the run still calculates, and **their pay record is identical with the check on and off** (proves pay is untouched); a person at the floor gets none; a Lagos site with a state amount uses it; a person with two sites is judged by the higher floor; a person who joined mid-month with an adequate rate gets none even though earned pay is below the floor; with listed components, an adequate total but inadequate counted part warns; a salary override is respected; an hourly person gets none from this check; a switched-off company, a company with no rule, and a supplementary run get none; an unverified rule in an onboarding client warns with the caveat; recalculating does not duplicate; another company's rule never applies (tenant isolation).
- **Existing behaviour:** a review with the warning open needs a note; an override needs a reason, another person and an audit entry; the warning does not stop submit. Golden datasets, the People check pre-run test, the Problems page, the payroll controls report and the compliance dashboard counts all stay green and unchanged.
- **Break-it runs:** skip the category test; compare earned pay instead of the rate; treat equal as below; apply one company's rule to another; run it on a supplementary run. Each must make a test fail.

## 7. Steps

1. Pure code and its unit tests (failing first). One commit.
2. The service file, the few lines in `payroll.ts`, and the integration tests. One commit.
3. Release note and an explain-back note (6 to 12 lines, one worked example with numbers). One docs commit.
4. Full suite, typecheck, lint; a browser check on a private database showing a warning on the run page, the review needing a note, and a company with it switched off showing none.

No migration, so nothing waits on the development database. It does read the minimum wage tables, which are not yet applied to the development database (a separate go of yours, already open).

## 8. Risks

- **The engine is critical and not touched.** I rejected adding the full-month components to the engine's result because the engine characterization test (`tests/characterization`) fixes the exact set of fields in each scenario's result, so a new field would fail it, and changing that test's expectation is not something I would do to fit a feature. The golden datasets compare selected fields and would not notice, so they are not the reason. The price is that the service recomputes the full-month components for the listed-components case; if it ever used different overrides from the engine it would disagree. A test with a salary override covers it.
- **False alarms** are the main product risk: hence the rate-based comparison, the exclusions, and warning only.
- **A real legal point is not mine to settle:** how the floor applies to part-months and part-time pay. The recommendation avoids the question by checking the rate. It is for the adviser, not for me.
- Volume: a company with many people under the floor gets one line each. Acceptable; a summary can be added later.

## 9. Questions for the founder: ANSWERED 2026-12-17 ("Accept all four": every recommendation below was accepted)

1. **What pay is compared?** (A, recommended) the person's full-month rate, so part-months and unpaid days never raise a false alarm; (B) what they earned this month against the full floor (noisy); (C) what they earned against a floor reduced for the days worked (needs the adviser to say how).
2. **A person worked at sites in different states this month: which floor?** (Recommended) the highest of them, so nobody is missed. The alternative is the site they worked most days.
3. **People paid only by the hour:** (recommended) leave them out, because the hourly minimum-pay warning already covers them and a part-time hourly worker is naturally under a monthly figure.
4. **A rule that is not verified yet, in a company the gate does not stop** (onboarding clients, non-bureau companies): (recommended) warn anyway and say the figure has not been verified; the alternative is to warn only when the rule is verified.

**Decisions in force from these answers:** (1) the full-month rate is compared, never earned pay; (2) with sites in several states, the highest floor among them applies; (3) people paid only by the hour are left out of this check; (4) a rule that is not verified, in a company the gate does not stop, still warns and says the figure has not been verified. The decisions already in force from the earlier plans are unchanged: a warning only, never blocks, never changes pay, no bypass.
