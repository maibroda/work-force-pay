# Phase A: payroll setup, and the "no payroll rule" error (plan, nothing built)

Written 2026-12-14. Phase A of `docs/plans/platform-redesign-audit-2026-12-14.md`, taking your "go with your recommendations". Plan only: no code, no migration. It touches the start of every payroll run, so it needs your "go" on this plan. It needs **no migration**.

## 1. The task in my words

A company that has not set up its payroll rules gets "No payroll rule is configured for this payroll date." and nothing tells it what to do. Make payroll setup visible and guided: say exactly which rules are missing or start too late, where to fix each, and offer a starting payroll rule for the company to review. Do not invent statutory values, do not silently create anything, and do not change how any payroll is calculated.

## 2. What exists (read, not assumed)

- **Four rules are needed to start a payroll**, each effective-dated and versioned: tax (PAYE), pension, payroll (hours, overtime, deduction limits, hourly-leave settings, share of the agreed rate) and employer cost. `assemble` in `payroll.ts` fetches all four at once, so the error you see is only **whichever one fails first**; fixing one can reveal the next.
- The message "No payroll rule is configured for this payroll date." comes from `payrollRuleFor` (`statutory.ts:162`). It fires when no rule covers the **period end date**: either the company has none, or every rule starts after that date, or every rule has ended. No test pins the wording, so it can be improved safely.
- **How a company gets rules today:** (a) a bureau creates a client and `copyStatutoryRules` copies the bureau's starting rules (the verified library: propose, verify, publish); (b) someone with `settings.manage` types a rule in Settings, Payroll rules; (c) the seed. A company that is neither a bureau client with starting rules nor set up by hand has none.
- Settings pages exist for all four: Statutory rules (`/settings/statutory`), Payroll rules, Employer cost rules; pension is on the statutory area. A verification gate already blocks a production client's payroll when a required statutory rule is unverified; I leave it alone.
- On the local dev database (synthetic) every company has all four rules from 2020-01-01, so **I cannot reproduce your error from that data**; the new tests will reproduce it (no rules; rules that start after the period).
- **The defaults in the schema and seed are security-company values**: 12 standard hours a day, 70% operative share, 15% back-office charge, 60 overtime hours. They must not become the starting values for a driver, cleaning or office company.

## 3. Proposed design

1. **A readiness check (pure, then a service).** For a payroll date it reports, for each of the four kinds: *OK*, *missing*, *starts later* (earliest start is after the date) or *ended*; plus whether the statutory three are verified (read from the existing verification, shown, not changed). Each problem is a plain sentence and names the screen.
2. **A "Payroll setup" card** on the Payroll runs page and the new-run form: the four rules with their status, and an "Open" link to the right settings page. When all are in place it is a single "Payroll setup complete" line. Nothing to configure per run: once the rules cover the dates, nothing more is asked.
3. **At the start of a run** (`assemble`), run the readiness check first. If anything is missing it refuses with **every** problem at once, in the four-part form you asked for (what happened, why, what to do, where to go), instead of whichever fails first. The existing messages stay for every other caller (leave, reports, inputs).
4. **A starting payroll rule for a company that has none.** A button, for people with `settings.manage`, opens the existing Payroll rules form **pre-filled** with a proposed starting rule and an effective-from date set to the start of the earliest period you will process. Nothing is saved until the person reviews and presses save, and saving goes through the existing audited `createPayrollRule`. This removes the common failure of a rule that starts after the first period.
5. **Not in Phase A (each needs its own plan):** weekly, biweekly and daily payroll periods (a payroll period is a calendar month today: the engine would change); commission-based pay; one template per employment category (the payroll rule has no per-category fields, so six templates would be six copies of the same rule); statutory starting values for a company that is not a bureau client (that needs a source of verified statutory values you control).
6. **The error wording** is done by a small change inside this phase: the message text names the screen. A clickable link and error codes need the structured error of Phase B, so in Phase A the link lives in the setup card, not in the message.

## 4. Files (planned)

New `src/lib/payroll/setup-readiness.ts` (pure) and a small service function; edits to `payroll.ts` (`assemble`), the payroll runs page and new-run form, the Payroll rules page (accept a "start" prefill), tests, docs. No change to `payrollRuleFor` and its siblings. No migration.

## 5. Tests first

Unit: the readiness rules (missing, starts later, ended, a gap between two versions, several problems at once, wording). Integration: a company with no rules gets all four problems named together and no payroll starts; a rule that starts after the period is reported as "starts later" with its date; after the rules are created the same run starts; a company of another tenant never sees this company's rules; the setup card needs `payroll.view`, the starting-rule button needs `settings.manage`; pay figures for the existing demo company are byte-for-byte unchanged (golden tests). I switch each new check off by hand once to prove a test fails.

## 6. Explain-back (draft for the build)

Before a payroll starts, the system now looks at the four rule books (tax, pension, payroll, employer cost) for the period's end date and says, in one list, which are missing, which start too late, and which screen fixes each. It changes no figure. *Worked example:* a new company, July 2026 payroll, no rules at all: today you see only "No payroll rule is configured"; after Phase A you see four lines (PAYE: missing, Pension: missing, Payroll: missing, Employer cost: missing), each with an Open button, and a "Start your payroll rule" button that opens the form with 1 July 2026 already filled in as the start date.

## 7. Questions for you

- **Q1. The starting payroll rule's values.** The existing defaults are security values (12 hours, 70%, 15%, 60). For a neutral starting form I would pre-fill *only what is not a company policy* and leave policy fields to be typed, OR pre-fill my suggestions. Which? My recommendation: pre-fill these suggestions, each marked "suggested, your policy": calendar-day proration, 8 standard hours, overtime 1.5, deduction limit 33.33% (the schema's own default), take-home floor 0%, the hourly and NHF settings exactly as the schema already defines them, share of the agreed rate and back-office charge left **blank** (they only matter for contract-rate staff and profitability). Please confirm or give your own figures; I will not invent any.
- **Q2.** Should the setup card appear for every company, or only those with payroll switched on? Recommended: every company that can open payroll.
- **Q3.** For companies that are NOT bureau clients: do you want a way to copy verified statutory rules from somewhere (for example from a platform-owned library), or is every non-bureau company expected to enter PAYE, pension and employer-cost rules by hand? This is the part Phase A cannot solve alone.
- **Q4.** Weekly, biweekly and daily payroll periods: wanted soon (it is an engine change, own plan), or later?

## 8. Risks and what I will not do

I will not change any calculation, any posted payroll, the verification gate, or any statutory value. A mistake in the readiness check could wrongly block a payroll that would have run, so it only reads, covers the same date logic as the lookups it checks, and the tests compare it with the lookups for the same dates. Not done, listed above: pay frequencies, commission, per-category templates, statutory sources.

## 9. Decisions and deviations (built 2026-12-14)

- Founder said "go with your recommendations", so Q1 to Q4 took my recommendations: neutral values pre-filled, policy figures blank (Q1); card for every company that can open payroll (Q2); non-bureau statutory rules entered by hand for now (Q3); weekly, biweekly and daily periods later in their own plan (Q4).
- **Pre-check placement.** In `assemble` (so the supplementary payroll gets it too), before the four lookups. The lookups themselves are untouched, so a rule found by a lookup is found by the check and the reverse: a test compares them in seven situations.
- **Verification is not part of the card.** The plan said the card would also show whether the statutory rules are verified. It does not: verification already has its own screen and its own gate (`enforceVerifiedRules`), and mixing the two would have made the card say "ready" or "not ready" on two different meanings. Left alone.
- **What the screens can and cannot fix.** The Payroll rules and Employer cost screens could not create a FIRST version (the form was hidden when none existed): fixed. The PAYE screen still cannot, and no screen can add a version in front of an existing one. I wrote a helper for the second and then took it out, because it changes four rule creators, three of them statutory, which this phase did not ask for. The refusal says what to do (ask support or copy from the bureau). Needs a decision before I build it.
- No migration, no new permission, no feature flag (the card only reads, and only shows when something is missing).
