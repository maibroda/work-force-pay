# The Nigeria 2026 starter pack, loaded as DRAFT and UNVERIFIED (plan, 2026-12-15)

**Status (2026-12-16): BUILT on branch `nigeria-pack`. The migration is written and rehearsed on a copy of a verified backup, and NOT applied to any database; it waits for your separate go.** The plan below is the original; the "Built" section at the end lists what changed. Statutory data plus a migration, so it waits for the founder's "go" on the design below. The founder's decision of 2026-12-15 (question 1): "GO to seed as DRAFT and UNVERIFIED. Do not activate on company creation. Activation must happen only through the authorised verification workflow after checking statutory requirements and effective dates." Question 5: the 30-day basis, 1.5x overtime and one-third cap are configurable proposals, not blanket policy, and must not be hard-coded.

## What I found (read from the code and the development database)
1. **Only PAYE has a draft state.** `TaxRule.active` exists (the guided first PAYE setup, #368, saves a draft with `active = false` and switches it on at publish). `PensionRule`, `PayrollRule` and `EmployerCostRule` have **no draft state**: a row with an effective date is live for payroll as soon as it exists. So "load as DRAFT" cannot be done today for three of the four rule books.
2. **The verification gate only exists for bureau clients.** `enforceVerifiedRules` blocks calculating, submitting, approving and locking only when the company is a client of a bureau and its engagement is ACTIVE (`statutory-verification.ts` line 56). A company that is not a bureau client has **no verification gate at all**: whatever rule is in force is used. The "adviser verified on/by" field the rules ask for exists only as the library's HR and Finance signatures on a release.
3. **The code is built on "no tax figure of its own".** The PAYE wizard's header says every band, rate and relief is typed in by the administrator from the adviser's schedule. A starter pack would be the first place WorkforcePay itself carries statutory figures. It has to be data with a visible source, never logic.
4. **The pack's PAYE bands equal the app's golden dataset exactly** (0% to 800,000; 15% to 3,000,000; 18% to 12,000,000; 21% to 25,000,000; 23% to 50,000,000; 25% above), and `TaxBand.rate` is stored as a percent (15.000). Pension 8% and 10%, NHF 2.5% of basic, NSITF 1% and ITF 1% are what the golden parameters carry. All of it is still marked "VERIFY with tax adviser" there, with `verified_by` empty.
5. **The old guarding defaults are column defaults** (70% share, 12-hour day, 60-hour overtime cap, 15% back-office, five loadings of 7.5, 25, 10.5, 22 and 20). A pack row must set every value explicitly. Removing the defaults is the separate "Prompt 7" change and needs its own go.

## Design I recommend
**A. One small additive migration: an `active` flag on the other three rule books** (`PensionRule`, `PayrollRule`, `EmployerCostRule`), `Boolean NOT NULL DEFAULT true`, exactly like `TaxRule.active`. Every existing row stays live (nothing changes for any company today). The rule lookups, the setup-readiness spans, the verification in-force lookup and the rule library listing all read `active = true` only. Down script: drop the three columns, guarded to refuse if any row is inactive. Dev database only, after a verified backup and a rehearsal, as for the error log.

**B. The pack is data, not logic.** `src/lib/payroll/packs/ng-2026.ts` holds the figures as typed data. Each value carries its **source label and status** from the founder's table: official (NSITF, PenCom), professional summary (PAYE bands, rent relief, pension rates, NHF, minimum wage exemption) or secondary (ITF). A test fails if a figure appears without a source or if the pack's PAYE bands differ from the golden dataset.

**C. Loading is an explicit action, never automatic.** "Load Nigeria 2026 starter pack" (Settings, Payroll rules; needs `settings.manage`) creates, for the caller's company only, one rule per book, all with `active = false`, effective 2026-01-01, version `2026.1-DRAFT`, and a banner "Draft from the Nigeria 2026 starter pack: not verified". It is **idempotent** (loading twice adds nothing) and never touches an existing rule. It is **not** run when a company is created. One audit entry says which draft rules were created.
- PAYE: six bands, rent relief (lower of 20% of annual rent or 500,000), minimum wage exemption (monthly pay of 70,000 or less, an annual ceiling of 840,000), PAYE due day 10 (flagged: another source says the 21st).
- Pension: employee 8%, employer 10%, on basic, housing and transport.
- Employer costs: NSITF 1%, ITF 1% (flagged secondary), and **all five loadings set to 0 explicitly** (nothing inherited; group life is not here, it is Prompt 7).
- Payroll rule values, shown as **proposals to confirm** on the form (not pre-accepted): 30-day basis, overtime 1.5 times on approved scheduled hours, one-third cap on recoverable non-statutory deductions, 8-hour technical fallback (flagged: used only to flag, never to pay overtime), NHF 2.5% of basic only for staff who opt in, back-office charge and operative share left at 0 and unused until the commercial-terms work (D).
- Shown as **"to confirm"** in the screen, with no value forced: the pension employer floor (18% or 20%), whether statutory deductions count inside the one-third cap, the PAYE remittance date (10th or 21st), ITF eligibility (5 or more staff or turnover of 50 million).

**D. Activation is the existing verification path, not a new one.**
- **Bureau client or bureau master:** the rules go through the library: propose, HR and Finance verify (neither the proposer), publish. The existing gate then applies. Nothing new.
- **A company with no bureau:** today there is no gate (finding 2). I propose a small, explicit activation step: "Activate" needs `settings.manage` and records **who verified, the date and the source** (the "adviser verified on/by" field), and refuses if the effective date leaves a gap or overlap (the checks of #366 already do this). That is the PAYE wizard's switch-on behaviour extended to the other books, not a new approval system.
- A company's own payroll never uses a draft: it is skipped by every lookup, so a pack loaded and left alone changes nothing about pay, and the existing "Payroll setup" card keeps saying the rule books are missing.

## Tests first
1. **Nothing live:** after loading, the four lookups (`taxRuleFor`, `pensionRuleFor`, `payrollRuleFor`, `employerCostRuleFor`) still find no rule for 2026, a payroll still refuses with the missing-rule message, and the setup card still lists all four as missing.
2. **Idempotent and isolated:** loading twice adds nothing; another company's rules are never read or written; an existing rule is never changed.
3. **Permission:** only `settings.manage` loads or activates; the audit entry holds ids only.
4. **Explicit values:** every pack row carries its values, the five loadings are 0, no 70/12/60/15 appears; a test reads the pack and fails if a figure has no source label, or the PAYE bands differ from `tests/golden/golden_tax_bands.csv`.
5. **Activation:** activating a draft makes it the rule in force; a gap or overlap is refused; the verified-by name, date and source are saved; for a bureau client the verified gate still applies.
6. **Migration:** after the migration every existing row is `active = true`, row counts unchanged on the backup copy, golden datasets and all payroll tests unchanged.
7. Mutation checks on the lookups' `active` filter (each lookup, one mutant each) and on the idempotence rule.

## Explain-back (planned)
Pressing "Load Nigeria 2026 starter pack" puts a full set of 2026 rule books into the company as drafts, each figure labelled with where it came from and how sure that source is. Nothing is used for pay while it is a draft. Someone with the right authority checks each figure against the official source, records who checked and when, and activates it; for a bureau client, HR and Finance sign in the library as today. Example: the draft PAYE rule shows the 15% band from 800,000 to 3,000,000, labelled "professional summary, to verify"; payroll for December 2026 still says "no payroll rule covers 31 Dec 2026" until activation. What could go wrong: a figure in the pack being wrong or out of date (hence the source labels and the re-verify-by date of 4 Mar 2027 in the founder's table), or someone activating without checking (hence the recorded name and date).

## Decisions for the founder
1. **Go for the design and its one migration** (an `active` flag on three rule books, defaulting to true)?
2. **Standalone companies:** is activation by a `settings.manage` holder who records who verified, the date and the source acceptable (my proposal), or must every company, bureau or not, pass the HR plus Finance signing?
3. **Payroll rule values** (30-day basis, 1.5 times, one-third cap): load them as proposals the user must confirm on the form (my proposal), or leave that rule book out of the pack and let each company type it?
4. **Re-verify date:** the founder's table says re-verify by 4 March 2027. Show that date on every drafted figure and as a warning once it passes?
5. **Not in this change:** group life cover, removing the guarding column defaults, schedule-based overtime (all Prompt 7), and seeding on company creation (you ruled that out).

## Built (2026-12-16): what differs from the plan, and the evidence
**Design change (reduces risk): drafts live in their own table, not behind an "active" flag.** The plan added an `active` flag to the pension, payroll and employer-cost rule books. Reading the code showed about 25 places that pick or list those rules (payroll, the verification gate, the setup checks, policy values, launch readiness), and one missed place could let an unverified rule decide pay. So the pack is staged in a new table, `StatutoryPackDraft`, that no lookup reads. A draft cannot decide pay because it is not a rule. No existing table changes.

**Other findings that shaped it:**
1. PAYE rules can only be set up by a bureau (a client's rules come from the bureau's statutory rule library; a company that is neither cannot create one). So the "authorised verification workflow" for PAYE is the existing library, where HR and Finance sign. The pack's PAYE activation saves a switched-off draft through the existing creator and stops there.
2. The existing pension, payroll and employer-cost creators put a rule live immediately for a standalone company (settings permission only). The pack therefore asks for the verifier, the day and the source before it calls them, shows which rule it would end-date, and refuses until that is confirmed.
3. A guard test forbids application code from using the seed's PAYE band constant. The pack carries its own labelled figures instead, and a test proves they equal the golden dataset.
4. The pack cannot save the NHF relief (the creator cannot save a relief switched off), so it is listed under "To confirm".

**Your answers, as built:** (1) go for the design: yes, with the table instead of the flag; (2) standalone companies: activation by someone with the settings permission who records who checked, the day and the source; (3) the payroll values are proposals that must be ticked as confirmed, and the three commercial figures are typed, not supplied; (4) every figure shows the 4 March 2027 re-check date and a warning once it passes.

**Files:** `prisma/schema.prisma` (one model), migration `20270221090000_statutory_pack_draft` with a guarded `down.sql`, `src/lib/payroll/packs/ng-2026.ts` (the data), `src/server/services/statutory-pack.ts` (load, list, activate), actions `loadStarterPackAction` and `activatePackDraftAction`, page `settings/statutory/starter-pack` (linked from Statutory rules and registered in `entry-modules.ts`).

**Evidence:**
- Tests: 8 unit and 10 integration. Honest note: for this piece I wrote the service and its tests together, not tests first, so the break checks below carry the weight.
- Break checks: 14 of 14 caught. Two survived at first (a non-number or negative typed entry; the rent relief missing from the PAYE draft); I added tests for both and re-ran them, and both are now caught.
- Full suite on a fresh private database: 495 of 496 files passed. The one failure was the guard in point 3, a real catch, fixed in the pack file; the guard and both pack test files were re-run and pass (49 tests). The full suite was not re-run end to end after that one-file change.
- Type check and eslint clean.
- Migration rehearsal on a copy of backup RP10: one new table; every other table's row counts unchanged; the three CHECKs and the unique index refuse what they should; the down script refused while an activated draft existed and ran once none did; after down, row counts, schema and constraints were identical to before; the re-up matched the first up. The development database still has no such table (4 tax and 4 pension rules there, untouched).
- **Not done:** no browser check of the new page; the migration is not applied anywhere, so the page cannot load against the development database yet.
