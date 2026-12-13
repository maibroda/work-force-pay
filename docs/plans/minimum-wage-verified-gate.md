# Plan: the statutory minimum wage as a required, verified setting (bulk onboarding 3b, slice 1b)

Written 2026-12-13. **Documentation only. Nothing here is built, and no migration is applied.** It follows the founder's decision 3 of 2026-12-13 (`docs/plans/bulk-onboarding-3b-staff.md`, section 0): **Rule 3 wins.** Until the adviser has verified the 70,000 figure, the unverified setting **blocks production payroll**, and **no named-approver exception can bypass it**.

Requirement IDs: CLAUDE.md rule 3 (statutory settings are data: effective-dated, version history, who and when, adviser verified on/by, payroll blocked while unverified), rule 2 (money), rule 4 (tests first: this is statutory and approval code), rule 5 (security and audit), rule 7 (migrations), rule 8 (a switch), rule 14 (documentation). It touches the statutory and payroll-gate modules, so it is a **critical-module change** and each slice stops for the founder's "go".

## 1. What the founder has decided about the setting

- Effective-dated statutory minimum wage, **70,000 a month, effective 19 July 2024, PROVISIONAL**, adviser verified on/by **blank**.
- Applicability is a **tenant setting, default ON** (the sources disagree on an exemption for a company with fewer than 25 workers). A **per-state override** is allowed.
- Jurisdiction, categories, exemptions and verification status are captured. **Activation by authorised users only.** The adviser decides which pay components count towards the floor (a setting).
- A **warning** on import (3b-3). **No** blocking exception at run approval and **no** named-approver bypass: the block is the verified-settings gate itself.

## 2. What exists today (read on 2026-12-13)

1. **The gate** (`src/server/services/statutory-verification.ts`, `src/lib/rule-verification.ts`). For a **production client** (a client of a bureau whose engagement is ACTIVE) the payroll is stopped, when calculating, creating a supplementary payroll, submitting, approving and locking, while a **required** rule in force on the period's end date is not verified. Every block is audited as `PAYROLL_BLOCKED_UNVERIFIED_RULES`. There is no override. Clients still ONBOARDING, the bureau's own company and companies that are not bureau clients are **not** gated (there is no library to check them against).
2. **Three required kinds**, fixed in code: `REQUIRED_RULE_KINDS = ["TAX", "PENSION", "EMPLOYER_COST"]` (PAYE, pension, employer contributions). The database enum `RuleKind` has the same three values.
3. **"Verified" is derived, not stored on the rule.** A rule is verified when a fingerprint of everything that decides what it does equals the checksum of a bureau **release** that is PUBLISHED or VERIFIED, **both HR and Finance have signed** (neither being the person who proposed it), and it has not been withdrawn (`ruleRelease`, `ruleVerification`; `fingerprintOf` in `rule-library.ts`). A rule changed after it was signed, or never put through the library, is not verified. A release carries a **source** ("the law, gazette or circular this comes from") and each signature carries a note.
4. **How a client gets a rule.** Publishing a release copies the bureau's rule rows to the chosen clients; a client cannot edit rules the bureau manages (`assertNotBureauManaged`); a new client starts from a copy (`copyStatutoryRules`).
5. **No minimum-wage setting exists.** `Organization.hourlyMinMonthlyPay` is the hourly-pay warning of the founder's H13 and is a different thing. The PAYE rule has a tax **exemption** for low earners ("minimum wage exemption", annual gross up to 840,000) which is part of the tax rule, not a pay floor. **The two must not be confused on screen:** the new one is labelled "Statutory minimum wage (pay floor)".
6. **Tests and seed that depend on the gate:** `tests/integration/verified-settings-gate.test.ts`, `tests/unit/rule-verification.test.ts`, the demo bureau seed `verifyBureauRules` in `prisma/demo-client.ts` (it verifies exactly the three kinds), and the tests that create bureau clients: 16 test files and the seed use `onboardClient`, engagements or the demo client (for example `acceptance-threeroots`, `bureau`, `client-portal`, `policy-activation-payroll`, `small-company`, `rule-library`, `verified-settings-gate`). Which of them make a client ACTIVE **and** run a payroll is not yet established; 1b-A must list them before 1b-C, and none is assumed unaffected.

## 3. Design

**The minimum wage becomes a fourth kind of rule in the same library, with the same two signatures, and joins the required kinds of the gate when it applies to the company.** No second verification mechanism.

1. **The setting as data** (one additive migration, `down.sql`, tested on a copy of the seeded database, **not applied to the development database until the founder says so**):
   - `MinimumWageRule`: company, version, effective from and to, **monthly amount** (`Decimal(14,2)`, handled in kobo through `src/lib/money-exact.ts`, never floating point), jurisdiction (default Federal Republic of Nigeria), the pay components that count (a list of component codes, chosen by the adviser; empty means the whole gross), an exemptions note, the categories it covers (empty means all), source note, who created it and when.
   - `MinimumWageStateAmount`: rule, state, amount, for a per-state override (the amounts are part of what is verified).
   - `Organization.minimumWageApplies`, **default true**, with an audited change record (who, when, reason).
   - Enum `RuleKind` gains `MINIMUM_WAGE`.
2. **Verification reuses the library.** The bureau proposes a minimum-wage release (with its source), HR and Finance each sign it (neither the proposer), the bureau publishes it to clients; the client's copy cannot be edited by the client. The fingerprint covers the amount, the state amounts, the components counted, the categories, the jurisdiction and the dates, so any later change makes it unverified again. The release page shows who signed and when: that is the **"adviser verified on/by"** record of rule 3, shown next to the setting.
3. **The gate.** The required kinds become a function of the company: PAYE, pension and employer contributions always; **the minimum wage when `minimumWageApplies` is on**. For each of the five steps the rule in force on the period's end date must be verified; **none in force is also a stop**, as for the other kinds. The message names the setting and says how to fix it; every block is audited; **there is no override**. The scope of "production client" is **unchanged**.
4. **What the setting does besides gating.** Nothing in the pay calculation. The onboarding check (3b-3) reads the figure in force on the deployment date and warns when rate x operative share is below it. A non-blocking warning inside the pay run for people paid below the floor is a separate decision (question 6).
5. **The provisional figure** is **data, never code.** It is seeded **only into the demo bureau**, as an unverified rule with the founder's values (70,000, 19 July 2024, provisional, source "to be confirmed by the tax adviser"), and the demo goes through the real propose, sign, sign and publish steps like the other kinds. A real bureau creates its own rule in the library from its adviser's advice; I do not pre-fill any real company.

## 4. Slices (each stops for the founder's "go"; migration slices need the migration go)

- **1b-A. Pure code, tests first, no database.** `src/lib/rule-verification.ts`: the new kind, required kinds by company, the fingerprint of a minimum-wage rule, the verdict text. Unit tests for every verdict (verified, unsigned, signed by the proposer only, changed after signing, withdrawn, none in force, applicability off).
- **1b-B. One migration and the library service.** The tables, the switch, the enum value; propose, sign, withdraw, publish, list and "cannot edit a managed copy" for the new kind; `copyStatutoryRules` copies it for a new client. **The gate still does not require it**, so no payroll changes behaviour in this slice.
- **1b-C. The gate starts requiring it.** Wiring in `statutory-verification.ts` (five steps), the payroll page status, the audit entry, the demo seed and every test fixture that needs a verified minimum wage, the release note. **This is the slice that can block payroll**; it ships only when the founder says so, and the bureau must verify and publish the figure before it is switched on anywhere.
- **1b-D. Screens.** The library page for the new kind, the setting's editor, the company switch with its reason and audit.

Because the existing three kinds are used in exhaustive lists, the type checker will find every place that needs the new value; I will report that list when 1b-A is written.

## 5. Tests, written first

Statutory and approval code, so tests precede code (rule 4): (a) the pure verdicts (1b-A); (b) a release of the new kind needs two signatures from two people who are not the proposer; (c) a changed amount, state amount or component list after signing is unverified; (d) a client cannot edit the managed copy; (e) a company's copy is isolated from every other company's (tenant isolation); (f) the gate stops all five steps for an ACTIVE bureau client with the figure unverified or missing, writes the audit entry, and does **not** stop an ONBOARDING client, the bureau itself or a non-bureau company; (g) switching `minimumWageApplies` off removes the requirement, needs a reason and is audited; (h) exact kobo arithmetic for the floor comparison; (i) migration up, down, up on a copy of the seeded database; (j) the golden datasets and the whole suite stay green.

## 6. Risks and what I would NOT do

- **1b-C blocks real payroll** for every ACTIVE bureau client until the minimum wage is verified and published: that is the founder's decision, and it matches rule 3. Nothing is deployed yet, so no live client is affected; before any deployment the bureau must verify the figure first.
- Not in this plan: a pay-run check against the floor (question 6), the sole-operator or controls work, the run-approval exception (withdrawn), and any change to PAYE, pension or employer rules.
- Findings to keep: the gate does not cover non-bureau companies (a company that is its own payroll user has no adviser library to verify against); rule 3 says "production clients", so please say whether that needs a plan of its own.

## 7. Questions for the founder, ANSWERED 2026-12-13 (every answer is the recommended one)

**Decisions:** (1) switching the requirement off for a company needs a mandatory reason, an audit entry **and a second authorised person's approval**; (2) the gate's scope is **unchanged** (bureau clients with an ACTIVE engagement; other companies are a finding for a separate plan); (3) until the adviser chooses the components that count, **the whole gross counts**, and the rule cannot be signed until the list is confirmed; (4) a per-state override is decided by **the site's state**; (5) categories and exemptions are **an optional category list (blank means all) plus a free-text exemptions note**, both part of what is verified; (6) a **non-blocking pay-run warning** for pay below the floor is wanted, as a later slice after the gate; (7) **no new adviser role**: the release's source and the sign-off notes must name the adviser or circular checked; (8) **order**: slices A and B first (nothing changes for payroll), the gate (slice C) is switched on **only when the founder says so**, after the bureau has verified and published the figure.

The original questions, with my recommendations, follow for the record.

### The questions as asked

1. **Applicability off.** A company that is exempt can switch `minimumWageApplies` off, and the requirement then disappears. Recommended: a reason is mandatory, the change is audited, and a **second authorised person** approves it (turning a control off is a security-sensitive act). Is that right?
2. **Scope of the gate.** Unchanged: bureau clients whose engagement is ACTIVE. Confirm, and say whether companies that are not bureau clients need their own plan.
3. **Components that count.** You said the adviser decides. Until the adviser chooses, recommended default: **the whole gross counts**, and the rule cannot be signed without the list being confirmed. Agreed?
4. **Which state decides** a per-state override: the state of the **site** where the person works, or the person's **state of residence**? Recommended: the site's state.
5. **"Categories" and "exemptions".** Recommended: an optional list of employee categories the rule covers (blank means all) and a free-text exemptions note that is part of what is verified. Is that what you meant?
6. **A warning inside the pay run** for anyone whose pay is below the floor (not blocking, never changes pay)? Recommended: yes, as a later slice, because it is the check payroll people will actually see each month.
7. **The adviser.** The rule's release has a mandatory source and each signature a note. Recommended: no new "adviser" role; the source and notes must name the adviser or circular checked. Or do you want a separate named-adviser field on the rule?
8. **Order.** Build 1b-A and 1b-B first (nothing changes for payroll), and switch the gate on (1b-C) only when you say so. Confirm.
