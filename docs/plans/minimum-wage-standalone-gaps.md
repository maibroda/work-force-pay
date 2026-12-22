# Plan: the two minimum wage gaps for companies that have no bureau (stand-alone companies)

Written 2026-12-18. **UPDATE 2026-12-19: the founder chose "build the recommended set"** (taking the recommendations of section 7: the closed door for a production company with no bureau, the guard test, and the one-line wording; no screen, no migration), built on branch min-wage-standalone-build (explain-back: docs/plans/minimum-wage-standalone-build-explain-back.md). **Question 1 ANSWERED 2026-12-19: yes, a company that is not a bureau's client will exist, but later.** So nothing more is built now; a separate plan for the platform-owned rule library (gap 1, option B) and the platform page to name approvers (gap 2, option A) is needed BEFORE the first such company is marked production, and until then the closed door keeps it stopped. Question 2 ANSWERED yes and built as docs/plans/bureau-own-company-gate.md; the bureau's own company is still not gated. ~~Documentation only. Nothing here is built~~ (the plan itself was documentation only, #416). It follows the minimum wage work merged through the gate (slice 1b-C, #386) and the named approver (#381). It covers the two items my notes list as "left for later":

1. **Gating companies that are not a bureau's clients** (the gate does not look at them at all).
2. **A screen to name an approver for a stand-alone company** (the service exists; no screen can reach it).

Requirement IDs: CLAUDE.md rule 3 (payroll for production clients is blocked while a required statutory setting is unverified), rule 4 (tests first), rule 5 (audit, server-side checks, tenant isolation), rule 14 (documentation), rule 15 (honesty). Gap 1 touches the **payroll gate**, a critical module, so building it waits for the founder's separate "go".

## 1. The finding that shapes this plan: today there are almost no stand-alone companies

Read from the code on 2026-12-18 (main at `a2e1b99`):

- **The only place the app creates a company is a bureau adding a client** (`src/server/services/bureau.ts`, line 151, which always sets `bureauOrganizationId`). There is no self-service sign-up and no screen that makes a company without a bureau.
- **The companies with no bureau are therefore the seed's** (the shared demo company, "Northern Guards Ltd" and the like, every one marked `isDemo`, which cannot produce a bank file or a statutory remittance), the **bureau's own company**, and the **companies the test suite builds**.
- **A platform administrator works only in their own company or a bureau's clients** (a company they have never been given is reachable only through read-only break-glass support access). The "mark this company as production" action (`setProductionFlag`) acts on the company in context, so it can mark only a company the platform administrator is working in.
- **A platform administrator cannot run payroll at all** (`PLATFORM_ADMIN_NO_PAYROLL`), and does not hold the minimum wage approve right by role.

So both gaps describe a company that **cannot be created through the product today**. Whether to build anything depends on one question for the founder (question 1): will there ever be a paying company that is not a bureau client?

## 2. Gap 1: the gate ignores a company with no bureau

**What happens today.** `statutoryVerification()` returns `gated: false` for any company with no `bureauOrganizationId`, because the rules are verified in a **bureau's** Statutory Rule Library and a stand-alone company has no library to check against. That covers all four kinds (PAYE, pension, employer contribution and the minimum wage), not only the minimum wage: a stand-alone company would run payroll with nothing verified. The 1b-C plan listed this as "still a finding for a separate plan"; this is that plan.

**The options.**

| | What it does | Cost | Verdict |
| --- | --- | --- | --- |
| **A. Closed door (recommended, if anything)** | A company with no bureau that has been **marked production** (`isProduction`) is **stopped** at calculate, supplementary, submit, approve and lock, with a plain message: "This company has no bureau, so its statutory rules cannot be verified. Payroll for a production company needs a bureau's Statutory Rule Library." Same audit entry, no override. Demo companies and unflagged companies are not asked (nothing changes for them). | Small. No migration, no new table, no new permission. One new field on the existing status, one message, the notice, tests. | Safe direction: it can only stop a payroll, never let one through. |
| **B. A platform-owned library** | The platform company holds a rule library with its own HR and Finance signers, and stand-alone production companies are verified against it. | Large: the library, the releases and the verification tables are keyed to a bureau; the platform would need signers, a screen, and a policy on who signs for whom. A migration is likely. | Only worth it if direct customers are a product decision (question 1). Its own plan. |
| **C. Do nothing, record it** | Accept the risk because the app cannot make such a company. Add one guard test that the only code that creates a company is the bureau's, so the assumption in section 1 cannot quietly stop being true. | Nearly none. | Reasonable if the answer to question 1 is "never". |

**My recommendation: A together with the guard test from C**, because the two together are cheap and close the hole permanently: A stops a production stand-alone company, and the guard test fails the day someone adds a second way to create a company, which is the moment the assumption would break. If the founder says direct customers are coming, B becomes its own plan and A stays as the safe default until it lands.

### 2.1 What A would change, in detail (if you say go)

1. `src/server/services/statutory-verification.ts`: when the company has no bureau, read `isProduction`. If it is set, return `gated: true` with a new field `noLibrary: true` and no verdicts. `bureauClient` stays false. Everything for a bureau client is untouched.
2. `enforceVerifiedRules()`: when `noLibrary`, write the same `PAYROLL_BLOCKED_UNVERIFIED_RULES` audit entry (with `reason: "no bureau library"` and no rules list) and throw the message above. All five call sites already go through this function, so no payroll code changes.
3. `statutoryStatus()` returns the field, and `StatutoryNotice` shows one extra line for it (the payroll page and the Minimum wage page both read the status).
4. Docs: release note, the plan 1b-C "who is not gated" line, an explain-back note.

**Not changed:** pay arithmetic, tax, pension, bank files, who is gated among bureau clients, ONBOARDING clients, the bureau's own company, demo companies, and every company that is not flagged production.

### 2.2 Fixture fallout (checked by search, the full suite decides)

Only three test files mark a company production (`tests/integration/policy-activation.test.ts`, `policy-values.test.ts`, `tests/unit/policy-activation.test.ts`), and **none of them runs a payroll**, so I expect no existing test to change. The tests-first cases are in section 4.

## 3. Gap 2: no screen can reach "name an approver" for a stand-alone company

**What exists.** The service is built and tested (`grantMinimumWageApprover`, `requireOwner` in `src/server/services/minimum-wage-approver.ts`): for a company with no bureau, **only the platform administrator** may name or revoke an approver; the company itself never may. The naming form and the Revoke button are on the company's own Minimum wage page, and they are shown **only to the owner of the register**.

**Why no screen reaches it.** For a stand-alone company the owner is the platform administrator, but a platform administrator cannot open that company's pages (section 1). There is also **no platform page that lists stand-alone companies** (the nearest, the module switches page, lists companies without a subscription, for a different purpose). So a stand-alone company that needs a second approver could not get one through the product. It is safe (nothing is let through), only unusable.

**The options.**

| | What it does | Cost | Verdict |
| --- | --- | --- | --- |
| **A. A platform page (only if question 1 is yes)** | A page for platform staff listing companies that have no bureau and are not a bureau, with, for each, the same list of approvers and the same form and Revoke button as the company page, driven by the same service and the same candidate rule. | Medium: one page, two actions, tests that a bureau's client never appears and that the company's own people never see it. No migration. | Build it **together with** the platform-owned library (Gap 1, option B), when stand-alone companies exist. |
| **B. Do not build now (recommended)** | Leave the service as it is, with the limit written in the explain-back note (already there, item 15). | None. | Right while no stand-alone company can exist. |
| **C. Second Company Administrator** | A stand-alone company that wants the requirement off appoints a second Company Administrator, who approves by role. This path **already works** today. | None. | The answer for the rare case in the meantime. |

**My recommendation: B**, with C as the workaround to state on the Minimum wage page for a company with no bureau (a one-line change in wording, no logic): "This company has no bureau, so no approver can be named for it; appoint a second Company Administrator." That wording is the only thing I would add now, and it is optional (question 3).

## 4. Tests, written first (only for the pieces you approve)

**Gap 1, option A** (extend `tests/integration/verified-settings-gate.test.ts`, each in its own company with `isolatedOrg()`, never the shared demo company):

1. A company with no bureau that is marked production: calculate, supplementary, submit, approve and lock are each refused with the "no bureau" message, and `PAYROLL_BLOCKED_UNVERIFIED_RULES` is written with the reason and **no** rule list.
2. The same company **not** marked production: payroll runs as today (no change).
3. A demo company marked production by a test: stopped like any other, because the production mark, not the demo flag, decides (the demo flag is documented as independent of it).
4. A bureau client is unchanged: the existing cases still pass, and a bureau client that is also flagged production is gated by its library, not by "no bureau".
5. Taking the production mark off lifts the stop for the next step.
6. `statutoryStatus` carries `noLibrary` and the notice shows the line.
7. **Guard test (option C):** a source scan that the only calls that create an organization in application code (`src`) are the bureau's `tx.organization.create` in `bureau.ts`. It fails with a message pointing at this plan, so a second creation path is a conscious decision.

**Gap 2:** no code, so no tests, apart from the wording line if you want it (a render test that a company with no bureau shows it).

For each, I run the new test before the change to show it fails, then after to show it passes, plus eslint, the type check, and the files that touch the gate. I break each new safeguard on purpose once (the production check ignored, the demo company exempted, the audit entry skipped) and show that a test fails.

## 5. What this does not do

- No platform-owned library, no new permission, no new table, no migration.
- No change to who is gated among bureau clients, to the minimum wage default (ON), to the two-person switch-off, or to any amount.
- Nothing is entered as a real figure for any company.
- It does **not** make an unverified rule verified; it only refuses to pay while there is nothing to verify against.

## 6. Risks

- **A flagged stand-alone company could not run payroll until a library exists.** That is the point (rule 3) and no such company can exist today, but it is the consequence: if the founder later wants direct customers, option B of Gap 1 must come before the first one is marked production.
- **The guard test is a source scan**, so it pins "one place creates companies" literally; a legitimate second place will need the test edited on purpose, with this plan in the message.
- **Bureau's own company** (`isBureau`) is not gated either, and a bureau that runs payroll for its own staff in production would do so unverified. It could be verified in its own library, because it is its own library owner. This is a separate finding, not part of this plan (question 2).

## 7. Questions for the founder

1. **Will there ever be a paying company that is not a bureau's client** (a direct customer)? If **never**: build nothing for Gap 2, and do Gap 1 as A plus the guard test, or only the guard test. If **yes, later**: the same, now, and a separate plan for the platform-owned library and the platform page, before the first such company is marked production. If **yes, soon**: tell me, and the library plan comes first.
2. **Does the bureau's own company run payroll for its own staff in production?** If yes, I would plan verifying its rules in its own library as a third small piece. If no, nothing.
3. **Do you want the one-line wording on the Minimum wage page** for a company with no bureau ("appoint a second Company Administrator")? Recommended yes; no logic changes.
4. **Gap 1 option A:** build it now (small, safe), or only the guard test? Recommended: both. Building it needs your separate "go".
