# Plan: the payroll gate for the bureau's own company

Written 2026-12-19. **UPDATE 2026-12-19: the founder gave the "go" and the plan's recommended answers were taken** (marked production, own library, page change included); built on branch bureau-own-gate-build (explain-back: docs/plans/bureau-own-company-gate-explain-back.md). Question 2 (who can set the mark for ThreeRoots' own company) stays open as an operational matter. ~~Documentation only. Nothing here is built, and no migration is needed.~~ (the plan itself was documentation only, #419; still no migration.) It answers question 2 of `docs/plans/minimum-wage-standalone-gaps.md` (section 7), which the founder answered **yes** on 2026-12-19: the bureau's own company runs payroll for its own staff in production. It is the "third small piece" that plan promised.

Requirement IDs: CLAUDE.md rule 3 (payroll for production clients is blocked while a required statutory setting is unverified), rule 4 (tests first), rule 5 (audit, server-side checks, tenant isolation), rule 14 (documentation), rule 15 (honesty). It changes the **payroll gate**, a critical module, so building waits for the founder's separate "go".

## 1. The gap in one paragraph

The gate (`statutoryVerification()` in `src/server/services/statutory-verification.ts`) asks "is this company a client of a bureau?" and, if so, checks the company's PAYE, pension, employer-contribution and (while required) minimum wage rules against that bureau's Statutory Rule Library. The **bureau's own company** has no bureau above it, so the gate waves it through: its own staff can be paid on rules HR and Finance never signed. Since the bureau does run production payroll for its own staff, that is a hole in rule 3.

## 2. What I read (code on main at `49ff61a`, 2026-12-19)

1. **The bureau's own rule tables are the master set.** `src/server/services/rule-library.ts` says so at the top: a release is proposed from the bureau's own rule rows, signed by one person from HR and one from Finance (neither the proposer), then published to the clients. A checksum pins exactly what was signed.
2. **So the bureau's own company already reads the very rows that are signed.** Its payroll takes the rule in force from the same tables (`inForceRules(client, orgId, …)` called with the bureau's id gives the master). The signatures and releases that cover the clients' rules also cover the bureau's, with `RuleRelease.bureauOrganizationId` equal to the bureau's own id. **No new library, no new signer, no new table is needed**: the gate only has to look in the library the bureau already owns.
3. **If a master is edited after it was signed, the checksum no longer matches**, the rule shows as unverified for whoever reads that master. A client holds its own signed copy, so it is not affected; the bureau's own company reads the master itself, so it would be blocked, which is the consistent result.
4. **Who is "production" for the bureau itself.** A bureau client is production when its engagement is ACTIVE. The bureau's own company has no engagement. The only mark that exists is the production mark a platform administrator sets (`isProduction`, `setProductionFlag`, permission `policy.production.set`, held by the platform administrator only). This is the same mark the closed door of `minimum-wage-standalone-gaps.md` uses, built on branch `min-wage-standalone-build`.
5. **The closed door deliberately skips a company with `isBureau`** (so it is judged by neither), which is exactly the gap this plan fills. **That closed door is built but not yet merged** (branch `min-wage-standalone-build`, uncommitted at the time of writing), so this plan is built on top of it: on today's `main` the bureau's own company, like every company with no bureau, is simply not gated.
6. **Other places that say "no bureau" for the bureau's own company** and would then disagree with the gate: the company's Minimum wage page (`minimum-wage-status.ts` sets `bureauClient` from `bureauOrganizationId` and shows no verdict), and the approver wording added by the closed-door build. Both must follow the gate so the page and the gate cannot disagree (CLAUDE.md rule 1, one implementation).

## 3. Design (recommended)

All inside existing modules. **No migration, no new table, no new permission.**

1. **One idea: "the library that applies".** In `statutoryVerification()`: the library owner is the company's bureau if it has one, otherwise **its own id when it is a bureau** (`isBureau`), otherwise there is none (stand-alone). Everything after that is unchanged: the same kinds (`requiredKindsFor`), the same `assessRules`, the same verdicts, the same audit entry, the same message ("…verify it in the bureau's Statutory Rule Library"), no override.
2. **When it stops payroll ("gated").** For a bureau client: engagement ACTIVE, as today. For the bureau's own company: **when it has been marked as a production company** (question 1). A bureau's own company that is not marked is told on the page but not stopped, exactly as a client still onboarding is today.
3. **A new field on the status, `ownLibrary`**, true for the bureau's own company, so the notice shows (it hides itself for a company that is neither a client nor a bureau) and says the verdicts come from the company's own library. `bureauClient` keeps meaning "client of a bureau", because the closed door and the page wording depend on it.
4. **The Minimum wage page** shows the same verdict for the bureau's own company (library = its own id), by the same shared function the gate uses, so a test can prove they agree. It no longer says "no bureau library rule to show" for a bureau.
5. **The closed door** stays for a company with no bureau that is **not** a bureau. A bureau marked production is never "no library": it is verified against its own.
6. **Approvers (unchanged, stated for clarity).** The owner of the bureau's own register is still the platform administrator (the existing rule for a company with no bureau above it), so naming a minimum-wage approver for the bureau's own company is the platform administrator's, and the workaround of a second Company Administrator is the same as for a stand-alone company. The hint wording on the page applies to it too (it has no bureau above it).

## 4. What this does NOT do

- No change to pay arithmetic, tax, pension, bank files or any amount; the golden datasets stay unchanged.
- No new library, signer, table, permission or migration; no override.
- No change to who is gated among bureau clients, to the closed door for a stand-alone company, or to the two-person switch-off of the minimum wage requirement.
- It does not make the bureau's own rules verified; it refuses to pay on rules that are not.

## 5. What it means the day it is on

1. **The bureau must have its own rules through the library before its own company is marked production.** For ThreeRoots that means the PAYE, pension, employer-contribution and minimum wage rows in force for its own payroll have a release signed by HR and Finance, which it needs for its clients anyway. If they are not, marking the company production stops its payroll with the usual message naming the rule. That is the intended protection.
2. **Nothing changes until someone marks the bureau's own company production**, so no existing company is affected the day this merges. The seeded demo bureau (ThreeRoots, `isDemo`) is not marked, so the demo is unaffected.
3. **A bureau's own payroll is verified by the same people who sign for its clients.** HR and Finance of the bureau sign the rule once; both the clients and the bureau's own company rely on it. I flag this as a design fact, not a risk: it is how the library already works.

## 6. Tests, written first (rule 4)

Each fails before the change and passes after. In a new file `tests/integration/bureau-own-company-gate.test.ts`, each in its own company (`isolatedOrg()`), never the shared demo company:

1. A bureau marked production whose rules were **never** put through the library: calculate, supplementary, submit, approve and lock are each refused with the rule named, and `PAYROLL_BLOCKED_UNVERIFIED_RULES` is written.
2. The same bureau with all four kinds proposed, signed by HR and by Finance (neither the proposer): payroll steps pass.
3. A rule **changed after signing** (amount, pension rate): blocked again, as for a client.
4. A bureau **not** marked production: not stopped, and told which rule is unverified on the status.
5. The bureau's own verdicts equal the verdicts a client of that bureau gets for the same rules (one implementation), and the Minimum wage page's verdict equals the gate's for the bureau's own company.
6. **Tenant isolation:** another bureau's signed release never verifies this bureau's own rules with identical content; a client's release status never counts for the bureau.
7. The closed door still stops a stand-alone company marked production and still does not stop a bureau marked production because of "no bureau".
8. Unit: the notice for `ownLibrary` (blocked, onboarding-style warning, verified line).

Then, as before: the new tests shown failing first; eslint, `tsc`, the four existing files that build a bureau and run payroll (`verified-settings-gate`, `minimum-wage-gate`, `acceptance-threeroots`, `policy-activation-payroll`); four safeguards broken on purpose (own library ignored, production mark ignored, other bureau's release accepted, page and gate allowed to differ); the unit suite; and the CI `verify` run as the full check.

## 7. Risks and what I would not do

- **A mistake here blocks real payroll by design**: marking the bureau's company production without its own rules verified stops its payroll. The protection is the explicit mark and the message that names the rule.
- **The mark is held by the platform administrator.** If the bureau's own company is not a company the platform administrator can work in (they work only in their own company or a bureau's clients), nobody could mark it. That depends on how ThreeRoots' own company and your platform login are arranged (question 2).
- **Fixture fallout is expected to be nil**, because only a bureau marked production is affected and none of the four existing bureau-building test files marks one; the full suite decides.
- I would **not** make a bureau's own company gated by default (without a mark): see question 1.

## 8. Questions for the founder

1. **When is the bureau's own company a "production" company?** Recommended: **when a platform administrator marks it** (same mark, same audit, as every other production company), because it adds nothing new to learn, changes nothing the day it merges, and cannot break the demo bureau or a test bureau. The alternative is **always** (every company that is a bureau is production), which is stricter but would stop the seeded demo bureau and every test bureau that runs its own payroll until its rules are signed.
2. **Can you mark ThreeRoots' own company as production?** The mark is held by the platform administrator for the company they are working in. In the seed the ThreeRoots users are a Company Administrator and bureau staff, with no platform administrator inside it, so nobody there could mark it today. Is ThreeRoots' own company the one your platform-administrator login works in? If it is another company, tell me how it is arranged and I will plan who marks it.
3. **Include the Minimum wage page change** (the page shows the bureau's own verdict, by the same function the gate uses)? Recommended **yes**: otherwise the page says "no bureau library rule" while the gate checks one.
4. **Build it now?** Building needs your separate "go".
