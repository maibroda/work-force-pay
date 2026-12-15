# Plan: the minimum wage screens and the second-person switch (bulk onboarding 3b, slice 1b-D)

Status: the founder answered questions 1, 2, 3 and 6 on 2026-12-14 with my recommended options (section 7); questions 4 and 5 take the recommended options too. Slice 1b-D1 is being built; 1b-D2 (screens) is not started. Follows `docs/plans/minimum-wage-verified-gate.md` (merged #360), slice 1b-A (#362) and slice 1b-B (#364).

## 0. What this slice is, in my words

1b-B made the statutory minimum wage a rule HR and Finance can sign and the bureau can publish, but only through the service: **there is no screen to enter it, no screen that shows the signers what they are signing, no screen that shows a company which rule it holds, and no way to change the company's "minimum wage applies" setting.** 1b-D adds those, and the second-person flow for the setting that you decided on 2026-12-13 ("switching the requirement off needs a reason, audit and a second authorised person"). It does **not** switch the payroll gate on (that is 1b-C, only on your word).

Requirement IDs touched: CLAUDE.md rule 3 (statutory settings are data, with "adviser verified on/by"), rule 5 (server-side authorisation, tenant isolation, maker and checker separation, audit of settings changes), rule 14 (documentation).

## 1. What exists today (read on 2026-12-14)

1. **The bureau's library pages** (`/bureau/rules`, `/bureau/rules/[id]`). The "put a rule version forward" form already lists a minimum wage rule if one exists in the bureau's tables (the service returns it), but its help text still says to create the version under Payroll, PAYE or Pension, and **nothing in the app can create a minimum wage rule**.
2. **A real gap in 1b-B.** The release page (`/bureau/rules/[id]`) shows the content of a PAYE, pension or employer-cost rule, and **has no branch for the minimum wage: HR and Finance would see a release with no figure on it.** Signing without seeing the figure is not acceptable, so this is the first thing 1b-D fixes. It is harmless today only because no screen can enter a rule.
3. **No company page for the setting.** Nothing shows a company which minimum wage rule it holds, whether it is verified, by whom and when ("adviser verified on/by"), or whether the requirement applies. `Organization.minimumWageApplies` exists (default ON) and **nothing can change it**.
4. **An existing second-person mechanism** (`policy-activation.ts`, legal governance G2): a person with the settings right asks, **a different person the founder has granted the approve right** decides, every attempt is kept, the switch is applied in the same transaction as the decision. It is tied to the legal-review gate and only turns policies ON, so it cannot be reused as it stands, but its **shape** is the pattern I would copy (request row, decision row, same-transaction apply, audit, advisory lock).
5. **Screen tools available:** `SmartForm` (text, number, date, select, textarea, checkbox), `ActionButton` with a typed reason, `PageHeader`, `Section`, `KV`, `Table`. The nav lists "Statutory rules" and "Employer cost rules" under Pay setup.

## 2. Proposed design

### 2a. Bureau: enter a minimum wage rule (new form on `/bureau/rules`)
A section "Enter a statutory minimum wage version" for people with `rules.manage`: version, effective from, jurisdiction (default Federal Republic of Nigeria), monthly amount, **state amounts as one line each ("Lagos = 85000")** so the form needs no new component, pay components that count (comma separated), a checkbox "The adviser has confirmed which pay components count (empty list = the whole gross)", categories, exemptions note. It calls the existing `createMinimumWageRule`. The form's help text and the page description are corrected, and the label always reads **"Statutory minimum wage (pay floor)"**, never confusable with the PAYE low-earner exemption.

### 2b. Bureau: show the signers what they are signing (release page)
For a minimum wage release the page shows the amount, start date, jurisdiction, each state amount, the components that count (or "the whole gross"), whether they are confirmed, the categories, the exemptions note and the fingerprint's first characters, next to the existing sign, publish and withdraw buttons. A rule whose components are not confirmed shows a plain "cannot be signed yet" line instead of a sign button.

### 2c. Company page: "Minimum wage" under Pay setup (read for everyone who can view payroll)
Shows, for the company in context: whether the requirement applies; the rule in force today and its dates; **verified or not, by whom (HR and Finance names) and when**, and the reason when not (from the existing pure check); the next rule if one is dated ahead; and any pending request to change the setting. A client sees its own copy only (tenant isolation tested). **Nothing on this page blocks payroll** (1b-C).

### 2d. The setting and the second person (needs ONE small migration)
A new table `MinimumWageSettingChange` (id, company, the value asked for, reason, who and when asked, status REQUESTED / APPLIED / DECLINED, who and when decided, decision reason), with the same checks as the activation records. Flow, copied in shape from `policy-activation.ts`:
1. **Switching the requirement OFF:** a person with the settings right asks, with a reason (at least 20 characters: the existing activation switches accept as little as 3, but this one removes a statutory check, so I chose a longer minimum; tell me if you want it changed); **a different person with the approve right** approves or declines with a reason; only on approval does `minimumWageApplies` change, in the same transaction as the record; every attempt, decline included, is kept and audited. One open request per company; an advisory lock stops two decisions racing.
2. **Switching it back ON:** see question 2.
3. **No override.** Turning the requirement off removes the requirement for that company only; it never makes an unverified rule verified. (Today the gate does not read it at all.)

### 2e. What this slice will NOT do
- It does not make the payroll gate require the minimum wage (1b-C).
- It does not edit a rule (a correction is a new version, agreed 2026-12-14).
- It does not check component codes against a client's real components (1b-C's per-client flag).
- It does not add the non-blocking pay-run warning (a later slice, your answer 6).

## 3. Slices, each stopping for your go

- **1b-D1. The setting's change flow (service, migration, tests; no screens).** The table, `requestMinimumWageChange`, `decideMinimumWageChange`, permissions, audit, tenant isolation, maker and checker, concurrency. **The migration needs your go.**
- **1b-D2. The screens (no migration).** 2a, 2b, 2c and the request/decide buttons of 2d, verified in the browser with synthetic data and screenshots.

## 4. Tests, written first

(a) A request needs a reason of the required length and the settings right; (b) the person who asked cannot decide it, nobody without the approve right can, and a decline leaves the setting ON; (c) approving changes the setting and writes the record and the audit entry in one transaction, and two decisions at once cannot both win (advisory lock, as for the activations); (d) one open request per company; (e) tenant isolation: a request, a record or a decision for company A is invisible and unusable from company B; (f) every audit entry carries ids and the kind of change, not the typed reasons; (g) the screens: the release page shows every field the signers sign (assert on the rendered text), the sign button is absent while components are unconfirmed, a client user sees only its own rule and cannot reach the bureau form, the server refuses a form post from a person without the right (a hidden button is not a control); (h) the migration up, down and up on a copy of the seeded database; (i) the whole suite stays green.

## 5. Risks and what I would NOT do

- A second approval flow is a second copy of a pattern. I keep it to the same shape and the same helpers so it reads like the activation flow; I do **not** merge the two (different gate, different approvers).
- The approve right is the sensitive choice (question 1). If only one person in the bureau holds it, that person cannot approve their own request and the switch becomes stuck; the screen says so plainly rather than offering a bypass.
- Screen work cannot be judged from tests alone; I will check each screen in the browser with synthetic data and report what I saw, including anything I could not check.

## 6. Questions put to the founder (answers in section 7)

1. **Who is the second authorised person?** (a) a NEW right, "approve a minimum wage setting change", held by the Company Administrator and nobody else by default, grantable to named people (recommended: least privilege, no coupling to the legal-review grants); (b) reuse the existing "may approve an activation" grant that you give to named people; (c) the HR and Finance roles that sign the rule.
2. **Switching the requirement back ON:** (a) direct, with a reason and an audit entry, no second person (recommended: it only restores the safe default); (b) the same two-person route as switching off.
3. **Who may ask for it to be switched OFF?** (a) anyone with the settings right in that company, including the bureau staff acting on a client (recommended); (b) only the bureau's Company Administrator.
4. **Where does the company page live?** (a) a new "Minimum wage" entry under Pay setup, next to "Statutory rules" (recommended); (b) a tab inside Statutory rules.
5. **State amounts on the entry form:** (a) one line each, "Lagos = 85000" (recommended: no new component, easy to check); (b) a repeating row component (more work, nicer to look at).
6. **Order and the migration go:** build 1b-D1 first (the table needs your go, applied only to a private test database), then 1b-D2 (screens)? (recommended) Or screens first with the switch left for later (the gate cannot go on before the switch exists).

## 7. The founder's answers (2026-12-14, all my recommended options)

1. **Approver:** a NEW right, "approve a minimum wage setting change" (`minimumwage.setting.approve`), held by the Company Administrator by default and nobody else; ~~grantable to named people through a custom role~~ (**corrected 2026-12-15: there are no custom roles in this codebase, so it cannot be given to a named person today; see section 8**). **Not** the platform administrator (consistent with the 2026-12-11 decision that it is not a payroll user and never a hidden extra approver).
2. **Switching back ON:** direct, with a reason and an audit entry; no second person. The change is still kept as a record.
3. **Who asks for OFF:** anyone with the settings right in that company, including bureau staff acting on a client; a different person with the approve right decides.
4. **Company page:** a new "Minimum wage" entry under Pay setup, next to "Statutory rules" (default taken).
5. **State amounts on the entry form:** one line each, "Lagos = 85000" (default taken).
6. **Order:** 1b-D1 (the table, the service, tests) first, then 1b-D2 (the screens). The table's migration is applied only to a private test database until the founder says otherwise.

## 8. Correction and what 1b-D2 found (2026-12-15)

- **No custom roles exist.** Question 1 offered the approve right as "grantable to named people through a custom role", and the founder accepted that wording. I had not checked that the system has custom roles; it does not. The only way to name a person is the policy-grant mechanism (`UserPolicyGrant`, used for the legal reviews and activation approvals), and it is not connected to this right. **Effect today:** only the Company Administrator role can approve switching the requirement off, and a company needs two Company Administrators to use the flow. **Open decision for the founder:** accept that for now, or build a named grant (a small migration and a screen, like the policy grants) in a later slice. Nothing is built for it.
- **Release page gap closed.** The release page now shows a minimum wage release in full, and offers no sign button while the components are unconfirmed (found in section 1, point 2).
