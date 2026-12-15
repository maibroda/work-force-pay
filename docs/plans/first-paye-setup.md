# Guided first PAYE rule setup (plan)

Status: PLAN ONLY. Nothing built. Written 2026-12-14 after the founder's approval of "a guided first-time PAYE setup screen for companies without an existing PAYE configuration", with: jurisdiction, applicable statutory configuration, effective date, validation, preview and activation; use verified Nigerian statutory requirements; do not hardcode outdated tax rules; do not activate unverified configurations; self-service; audit trails and permissions kept.

Requirement IDs touched: statutory settings are data, not code, with an adviser-verified field and payroll blocked on an unverified rule (CLAUDE.md rule 3); audit (rule 5); access control (rule 5); MFA on settings; tests first (rule 4); scope discipline (rule 9). This touches a critical module (statutory) and the rule library, so it waits for your "go" per slice.

## 1. What exists today (read, not assumed)

- **Where a PAYE rule can come from.** Only three places: (a) the seed; (b) `createTaxRuleVersion` (Settings, Statutory rules), which can only add a new version of an EXISTING PAYE rule (the form is hidden when none exists) and is refused for a bureau client; (c) the bureau's rule library: the bureau holds the master rules in its own company, a release is PROPOSED, signed by one HR person and one Finance person (neither the proposer), then PUBLISHED to every client. Only the bureau creates companies, so a company with no PAYE rule is in practice either **the bureau itself** (a new bureau with no master rule) or **a bureau client the bureau has not published a PAYE rule to** (for example the first client, created before any rule was published).
- **Verification lives only in the library.** A tax rule row has no "verified by / on" field. The payroll gate (`enforceVerifiedRules`) stops a payroll only for a client of a bureau whose engagement is ACTIVE; it checks the two signatures in the library. The bureau's own company, a client still onboarding, and a company that is not a bureau client are NOT stopped. So today "do not activate an unverified rule" cannot be enforced for a company outside the library. That is the central finding of this plan (question Q1).
- **A rule can be switched off.** `TaxRule.active` exists; the payroll's PAYE lookup ignores a rule that is not active (Phase A reports it as "every version is switched off"). The library's fingerprint (what the two signatures are pinned to) covers bands, reliefs, exemptions, filing dates and names, but **not** the rule's own `active` flag, so a rule can be signed while switched off and switched on afterwards without invalidating the signatures. This is what lets "draft until verified" work with no migration.
- **Hazard found.** `installInto` (publishing to a client) copies the rule's `active` value, and `startingRuleIds` (what a NEW client receives at creation) includes any master rule that has not been put into a release and has started. So a draft (switched off) master that nobody has proposed yet would be copied to new clients as a switched-off rule, and the later real publish would say "already held" and leave them with it switched off. Must be closed first (section 4, item 6).
- **A hard-coded schedule exists, in the wrong place.** `NTA_2025_BANDS` in `src/lib/payroll/paye.ts` is used only by the seed and by tests. The wizard must never import it. I cannot vouch for those figures and do not copy them; the adviser's verification stays the authority.
- **Pure pieces I can reuse.** `computePayeKobo` (exact PAYE in whole kobo, with the relief and exemption kinds) for the preview; `validateTiming` and `overlappingVersion` for filing dates and clashes; `fillProblem` and the coverage check from Phase A for dates.
- **No state dimension.** A PAYE rule is national in the data (no state on it); the employee's state of residence decides where the PAYE is remitted (existing "State not recorded" handling). So "jurisdiction" in the wizard is the Federal Republic of Nigeria, stated as text, with the legal source typed in; it is not a pick-list I could get wrong.

## 2. What I would build

A guided screen, **Settings, Statutory rules, "Set up PAYE"**, for the people who can create the master rule (the bureau, or any company flagged as a bureau). Six steps; nothing is saved until step 6.

1. **Jurisdiction and source.** Fixed text: Nigeria, personal income tax (PAYE). You type: the rule name and code, a version label, and the **legal basis** (the law, section, gazette or circular). Required, because the library needs it to propose the release.
2. **Effective date.** The date the rule starts. Checked against any existing versions (none for a first rule).
3. **Statutory configuration.** Bands (one per line: lower, upper, rate, as the existing form takes them), reliefs (each of the existing kinds: percent of gross, fixed annual, percent of rent capped, employee pension, NHF, NHIS, with the fields that kind needs), exemptions (annual gross ceiling), and the optional filing dates and late penalty (blank = not set, as today). **No figure is pre-filled.** They come from you or your tax adviser.
4. **Validation (pure, on the server).** Plain sentences, each naming the field. Blocking: bands do not start at 0, leave a gap or overlap between one band and the next, have more than one open-ended band or none, a rate outside 0 to 100; a relief missing what its kind needs; an exemption ceiling below 0; duplicate codes; filing dates that are not real days; no legal basis; an effective date that clashes with an existing version. Warning only (does not block): a rate that falls from one band to the next (PAYE is normally progressive), no filing dates set.
5. **Preview.** You type a sample monthly pay (invented figures, labelled "sample, nothing is saved"): regular taxable, irregular taxable, employee pension, basic, rent. The screen shows, worked by the same exact function the payroll uses: annual gross, each relief applied, chargeable income, tax in each band, annual tax and monthly PAYE. You can run two or three samples side by side. Nothing is stored.
6. **Save as a draft and go live.** Saving creates the rule **switched off** (a draft) and audits it. The same page then shows a checklist, with the right button for the right person: put forward for verification (rules.manage), verified by HR, verified by Finance (neither is the proposer: existing rule), then **Activate and publish** (rules.manage). Activation switches the master rule on and publishes it to the clients in one audited step, and is refused unless both signatures are in and the rule still matches what was signed. Until then the company's payroll says, in the Payroll setup card, that a draft PAYE rule exists and is waiting for HR and Finance, and who has signed.

**A bureau client with no PAYE rule** (the other case) does not get the wizard: PAYE for a client is the bureau's to publish. Its Payroll setup card names the bureau and says it has not published a PAYE rule to this company yet. The bureau's library page lists the clients with no PAYE rule and lets bureau staff publish the verified rule to them (the library already supports publishing a released rule to the clients that do not have it; I will confirm in slice 3 that the page offers it).

## 3. Safeguards

- No tax figure is typed into code. The wizard has no defaults; a guard test fails if any file other than the seed and tests imports `NTA_2025_BANDS`.
- An unverified rule is never switched on by the wizard. Activation needs both library signatures and the fingerprint match, checked on the server in the same transaction.
- Nothing existing is changed: the first rule has nothing to change; a later version keeps using the existing creator and the Phase A gap rules.
- Permissions: draft = `settings.manage` (and MFA as for settings); put forward and activate-and-publish = `rules.manage`; verify = `rules.verify` by HR and by Finance, never the proposer. No new permission. Every step is audited (`TAX_CONFIGURATION_CHANGE` with draft true, the existing `RULE_RELEASE_*` actions, and one new `TAX_RULE_ACTIVATED`).
- Tenant isolation: everything reads and writes the caller's own company (the bureau's master rules are in the bureau's company); tested across two companies.
- Synthetic data only in the preview and the tests.

## 4. Slices (each its own PR, each waits for your go; no migration in any)

1. **Pure rules and the two fixes (no screen).** `validateTaxRuleSetup` (blocking errors and warnings) and the preview helper in `src/lib`, with unit tests; the guard test on `NTA_2025_BANDS`; `createTaxRuleVersion` gains a draft option (creates it switched off); `startingRuleIds` stops handing a switched-off master to new clients; the Payroll setup text for a PAYE rule that is switched off says a draft exists and what it is waiting for. Tests first, with mutation checks.
2. **The guided screen.** The page, the validate and preview server actions (no writes), save as draft, the checklist with propose and the links to verify; navigation registration; permission and tenant tests.
3. **Go live.** Activation inside publish (refused unless fully signed and matching), the audit action, the library page's "clients with no PAYE rule" list, the message for a bureau client, release notes, explain-back.

Items 1 to 6 of the wizard map to slices 1 to 3: validation and preview in 1, steps and draft in 2, activation in 3.

## 5. Tests I would write first

Unit: each blocking validation (gap, overlap, no zero start, two open bands, rate over 100, relief missing a field per kind, duplicate code, bad filing date) and each warning; the preview figures against hand-worked examples with invented numbers; the guard on `NTA_2025_BANDS`. Integration: a draft is ignored by the payroll's lookup; activation is refused with one signature, with none, after the rule was changed since signing, and by someone without `rules.manage`; activation with both signatures switches it on and publishes it and the signatures stay valid (the fingerprint does not move); a new client never receives a draft; another company's draft is invisible; the audit trail has each step; the Phase A check agrees with the lookup at each stage. Mutation checks on activation, the draft filter and the validation.

## 6. Questions for you

- **Q1. Companies that are not a bureau and not a bureau client.** They have no library, so there is nobody to verify their PAYE rule and no way to block them. Do such companies exist in production, or is every company either the bureau or its client? My recommendation: treat them as not supported for now. The screen says plainly that PAYE rules for this company come from a bureau's library. If you do have them, the alternative is a two-person sign-off inside the company itself, which is a new mechanism and its own plan.
- **Q2. Only the first rule, or every new PAYE version?** Today the bureau's own payroll uses a new master version the moment it is saved, before HR and Finance sign. I would make only the FIRST rule a draft until verified (this plan), and list "every new PAYE version is a draft until verified" as a separate decision, because it would stop the bureau's own payroll at a year change until two people sign. Agree?
- **Q3. Who presses "Activate and publish".** Anyone with `rules.manage` (as publishing works today), after both signatures. Or should it be a third person, neither the proposer nor a verifier? My recommendation: as today (anyone with the permission), because both signatures already carry the control.
- **Q4. Where the figures come from.** You or your tax adviser type or paste the bands, reliefs and exemptions from the adviser's schedule; I put nothing in. OK? (I could add a spreadsheet upload for bands later; not in this plan.)

## 7. Risks and what I will not do

- A mistake in the validation could wrongly refuse a legitimate schedule (for example a band structure I did not foresee). Mitigation: only gaps, overlaps, a missing zero start and obviously invalid values block; anything judgement-based is a warning.
- Changing `startingRuleIds` and the creator touches the statutory module and the library. Hence slice 1 is small, tested first and mutation-checked, and waits for your go.
- I will not pre-load any tax rate, band, relief or date, change an existing rule, verify anything on anyone's behalf, switch on an unverified rule, or run any migration.
- Not covered: the state-level remittance side of PAYE, weekly or daily periods, and editing an existing version in place.
