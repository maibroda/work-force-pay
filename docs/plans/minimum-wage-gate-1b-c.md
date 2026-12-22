# Plan: the gate starts requiring the minimum wage (bulk onboarding 3b, slice 1b-C)

Written 2026-12-16. **Documentation only. Nothing here is built, and no migration is needed or applied.** It is the detailed plan for slice 1b-C of `docs/plans/minimum-wage-verified-gate.md` (PR #360, decisions of 2026-12-13), written against the code as it stands after slices 1b-A, 1b-B, 1b-D1, 1b-D2 and the named approver (main at `d6ce373`).

Requirement IDs: CLAUDE.md rule 3 (payroll for production clients is blocked while a required statutory setting is unverified), rule 4 (tests first: this is statutory, approval and audit code), rule 5 (audit, server-side checks, tenant isolation), rule 8 and the founder's decision 8 (the gate is switched on only when the founder says so), rule 14 (documentation), rule 15 (honesty). It changes the **payroll gate**, a critical module, so it stops for the founder's "go". No pay arithmetic, tax, pension or bank-file code changes.

## 1. What this slice does, in one paragraph

Today the gate stops a production client's payroll (a client of a bureau whose engagement is ACTIVE) while PAYE, pension or employer-contribution rules in force on the period's end date are not exactly what HR and Finance signed. This slice adds the **statutory minimum wage (pay floor)** to that list **for every company where the requirement applies** (the setting `minimumWageApplies`, default ON). Same five steps, same audit entry, same "no override". A company that has been switched off through the two-person flow is not asked for it.

## 2. What exists today (read on 2026-12-16)

1. **The gate.** `src/server/services/statutory-verification.ts`: `statutoryVerification()` finds the rule in force for each kind, loads the bureau's releases, calls `assessRules()`, and says `gated` when the engagement is ACTIVE. `enforceVerifiedRules()` stops the step, writes `PAYROLL_BLOCKED_UNVERIFIED_RULES` and throws. Called from `payroll.ts` at calculate (line 422), submit (1300), approve (1363), lock (1438) and supplementary (1542). `statutoryStatus()` feeds the payroll run page and `StatutoryNotice`.
2. **The pure part is ready and unused.** `src/lib/rule-verification.ts` already has the fourth kind `MINIMUM_WAGE`, its name, and `requiredKindsFor({ minimumWageApplies })`, with unit tests (`tests/unit/rule-verification.test.ts`). `REQUIRED_RULE_KINDS` still lists only the three always-required kinds, and **nothing calls `requiredKindsFor`**, so no payroll behaviour has changed.
3. **The library handles the kind.** The rule is entered by the bureau, proposed, signed by HR and by Finance (neither the proposer, and the components list must be confirmed before it can be signed), and published to clients. `copyStatutoryRules` and `startingRuleIds` already copy it to a new client.
4. **A second copy of the verdict exists.** `src/server/services/minimum-wage-status.ts` (the company's Minimum wage page) builds the same "is it exactly what HR and Finance signed" verdict for the minimum wage on its own. **The gate must not be a third implementation**: both must call one shared function (CLAUDE.md rule 1).
5. **The switch-off.** `minimumWageApplies` defaults to ON for every company (`prisma/schema.prisma`, `Organization`). It is switched off only through a request plus a decision by a different person who may approve: a Company Administrator, or a **named approver** (option B, merged as #381). The named approver can decide that request and nothing else; they gain no power over the gate.
6. **What does not know about the minimum wage yet:**
   - `prisma/demo-client.ts` `verifyBureauRules()` puts PAYE, pension and employer-contribution rules through the library. It does **not** create or verify a minimum wage rule, so **the demo client (ACTIVE) would be blocked**.
   - The launch checklist (`src/server/services/launch-readiness.ts`, `ruleRows`, key `RULES`) checks the same three kinds, so it could say "ready" for a client the gate will block.
   - `StatutoryNotice` lists whatever verdicts it is given, so it will show the fourth line without a change; the wording for "switched off" and the fix instructions need a small addition.
7. **Who is not gated (unchanged).** Clients still ONBOARDING (told plainly, not stopped), the bureau's own company, and companies that are not bureau clients (no library to verify against; **a company with no bureau that is marked production is now stopped, 2026-12-19, docs/plans/minimum-wage-standalone-gaps.md**; still a finding for a separate plan).

## 3. Design

All of it is in the existing modules; **no migration, no new table, no new permission.**

1. **One shared verdict for the minimum wage.** Add one function in `src/server/services/minimum-wage-rules.ts` (next to `minimumWageRuleInForce`) that returns the rule in force on a date as an `InForceRule` (label, version, fingerprint from `minimumWageFingerprint`). `minimum-wage-status.ts` and `statutory-verification.ts` both use it, so the company page and the gate can never disagree. A test proves they give the same verdict for the same data.
2. **The gate reads the company's requirement.** In `statutoryVerification()`: select `minimumWageApplies` with the organization; compute `kinds = requiredKindsFor(org)`; add the minimum wage rule in force to `inForceRules()` when it is required; load releases for `kind in kinds`; call `assessRules(rules, facts, kinds)`. Everything else (the five steps, `gated`, the audit entry, the message) is unchanged.
3. **None in force is a stop, as for the other kinds** (the founder's decision 2026-12-13): "There is no statutory minimum wage (pay floor) rule in force on this date."
4. **A switched-off company is not asked.** The verdicts list simply has three entries. The payroll page and the Minimum wage page say that the requirement is switched off and link to the history.
5. **The message** names the setting and how to fix it. For the minimum wage it adds one sentence: if the requirement does not apply to this company, it can be switched off on the Minimum wage page, which needs a second person's approval (question 3).
6. **The demo and every fixture.** `verifyBureauRules()` creates the bureau's minimum wage rule through the real service (`createMinimumWageRule`) and puts it through propose, HR signs, Finance signs, publish, like the other kinds. The demo bureau's figure is the founder's provisional one (70,000 a month from 19 July 2024) with the source "Demo data: synthetic sign-off. A real bureau must have its adviser confirm the figure." It is seeded **only into the demo bureau**, never a real company.
7. **The launch checklist** (`ruleRows`) gains the minimum wage row so "ready" and "blocked" cannot disagree (question 2).
8. **Audit.** The existing entry already carries each rule's kind, label and reason, so the minimum wage appears as `MINIMUM_WAGE` with no change to the entry. Entries hold ids, labels and reasons, never personal data.

## 4. What this slice does NOT do

- No change to pay arithmetic, tax, pension, employer cost or bank files; the golden datasets must stay green and unchanged.
- No pay-run warning for people paid below the floor (decision 6: a later slice), no onboarding warning (3b-3), no blocking exception at run approval, **no bypass by a named approver or anyone else**.
- No change to who is gated, no new switch (question 1), no new permission, no migration.
- No real minimum wage figure is entered for any real company.

## 5. What changes for you the day it is on (the consequences)

1. **Every ACTIVE bureau client's payroll is blocked until its bureau has the minimum wage verified and published**, because the requirement is ON by default and nothing is published yet. That is rule 3 and your decision; nothing is deployed, so no live client is affected.
2. **The development database.** Per my records these migrations are **not applied** to it: D7 slices 1 and 2, bulk onboarding phase 2, 3b slice 1a, minimum wage 1b-B and 1b-D1, the named approver (`20270222090000`), and the error log, payroll issue and statutory pack ones from other sessions. The gate reads the minimum wage tables on every payroll step, so **running this code against that database before those migrations are applied would break payroll steps for bureau clients.** The order is: your go on the migrations, then the code. Each needs your separate go; I apply nothing.
3. **The demo data.** After the migrations, the demo client's October month needs a verified minimum wage: either a re-seed (which now does it) or the bureau enters, signs and publishes it on the screens (a good test of the real flow). Your choice at that time.
4. **Back periods.** A supplementary payroll or recalculation for a month that ends **before the earliest minimum wage rule's start date** has no rule in force and is stopped. The bureau would have to enter the earlier version from its adviser. I will not enter earlier figures from memory (question 4).
5. **Switching off and on.** A run approved while the requirement was off is checked again at lock: if the requirement is switched back on and the figure is unverified, the lock is stopped. That is intended.

## 6. Tests, written first (rule 4)

Each must fail before the change and pass after. Extend `tests/integration/verified-settings-gate.test.ts` unless noted.

1. **Stops all five steps**: an ACTIVE bureau client with the minimum wage never put through the library, then proposed only, then signed by one, then changed after signing (amount, a state amount, the counted components): calculate, supplementary, submit, approve and lock are each refused with the rule named, and the audit entry lists `MINIMUM_WAGE` and the reason.
2. **None in force** (no rule; a rule dated after the period) is refused.
3. **Verified passes**: both signatures, published; a payroll calculates, submits, approves and locks.
4. **Switched off** through the two-person flow: the requirement disappears and payroll runs with no minimum wage rule at all; **a named approver exists but changes nothing about the gate** (an unverified, switched-on company stays blocked); switching back on blocks the next step.
5. **Who is gated is unchanged**: ONBOARDING (not stopped, told which rule is unverified), the bureau's own company, a non-bureau company.
6. **Tenant isolation**: one bureau's signed minimum wage release never verifies another bureau's client with identical content; one company's switched-off setting never affects another's.
7. **One implementation**: the company page's verdict and the gate's verdict are equal for the same data (new test beside `minimum-wage-status`).
8. **Status and notice**: `statutoryStatus` returns four verdicts when required and three when switched off; the notice text for blocked, onboarding, verified and switched off.
9. **Fixtures**: the three test files that build the demo client themselves (`acceptance-threeroots`, `policy-activation-payroll`, `verified-settings-gate`, which also has its own bureau fixture), and the ones that read the seeded demo data (`demo-company`, `seed-synthetic-data`, `zz-end-to-end`, `e2e/smoke.spec.ts`, and `prisma/seed.ts` itself) still pass; `demo-company` asserts the demo's minimum wage is verified. The two bureau tests that use `updateEngagement` (`bureau`, `rule-library`) do not run payroll, so I expect no change there, but the full suite decides.
10. **Launch checklist**: the RULES row fails while the minimum wage is not verified and passes when it is (if question 2 is a yes).
11. **No arithmetic change**: the whole suite, linter, type check and the golden datasets are green, and I run them rather than quote CI.

## 7. Steps, if you say go

1. Tests 1 to 8 and 10 first, run to show they fail.
2. The shared function, then the gate, then the message, notice and checklist.
3. `verifyBureauRules()` and the fixtures; run every file in item 9.
4. Break-it-on-purpose runs on the new safeguards (kind not required, switched-off ignored, none-in-force allowed, other bureau's release accepted), each must break a test.
5. Browser check on a private database with synthetic data: the blocked notice, the message, the verified line, the switched-off line.
6. Release note, explain-back note, report. One PR, code and tests in one commit, docs in another. **I do not merge**: merging is what switches the gate on (question 1), and that is yours.

## 8. Risks and what I would not do

- **It blocks real payroll by design** once switched on; the protection is that nothing is deployed and that you decide the moment (merge).
- **Fixture fallout** is the likeliest cost: every test that makes a client ACTIVE and runs payroll must now have a verified minimum wage. Section 6, item 9 lists those I found by search; a type check cannot find the rest, so the full suite is the check and I will report anything else it finds.
- **A stale development database** is the operational risk (section 5, item 2).
- **Findings, not built:** companies that are not bureau clients are never gated (a separate plan); the 70,000 figure is **provisional and unverified** until your tax adviser confirms it; PR #367's body still carries my earlier wrong "custom role" sentence.

## 9. Questions for you, ANSWERED 2026-12-16 (the founder accepted all five recommendations)

**Decisions:** (1) **no runtime switch**: merging the slice is the moment the gate goes live, and I do not merge it; (2) the **launch checklist** includes the minimum wage in this slice; (3) the block message for the minimum wage **also says** it can be switched off on the Minimum wage page with a second person's approval; (4) **back periods** before the earliest rule stay stopped, and earlier versions are entered by the bureau from its adviser, never from my memory; (5) the **demo** minimum wage goes through the real propose, sign, sign and publish steps with synthetic signers and a source that says it is demo data. Building still waits for the founder's separate "go" (critical module), and the migrations on the development database for a separate go.

The questions as asked, with my recommendations, follow for the record.

1. **How is it switched on?** Recommended: **no runtime switch.** The code is the gate, and merging it is the moment you choose (decision 8). A switch that turns a statutory gate off is itself a hole in rule 3, and "default OFF" would need someone to remember to turn it on. The alternative is a platform-administrator switch, default OFF, audited, which would let the code be merged and deployed before the gate is live. Which do you want?
2. **Launch checklist.** Recommended: **yes**, include the minimum wage in the checklist's RULES row in this slice, so it cannot say "ready" about a client the gate blocks. Or leave the checklist alone for now?
3. **Message wording.** Recommended: when the minimum wage is the reason, the block message also says it can be switched off on the Minimum wage page with a second person's approval. Agreed?
4. **Back periods.** Recommended: keep "none in force is a stop" for periods before the earliest rule, and the bureau enters earlier versions from its adviser when it needs to pay such a month. The alternative is to let periods before the first rule through without a check, which would quietly skip the control. Which?
5. **The demo.** Recommended: the demo bureau's 70,000 goes through the real propose, sign, sign and publish steps with synthetic signers and a source that says it is demo data (this is how I read decision 5 of 2026-12-13). Or do you want the demo left unverified so the demo client shows the blocked state?
