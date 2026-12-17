# Plan: a warning in the bulk onboarding check for guards paid below the statutory minimum wage (bulk onboarding 3b-3, the wage-floor piece)

**Status: plan only. Nothing is built, and no migration is needed.** Written 2026-12-17, after the pay-run warning (#392) and the minimum wage gate (#386) were merged. The founder accepted all six recommended answers on 2026-12-17 (section 8). The build still waits for a separate "go".

Requirement IDs: CLAUDE.md rules 2 (money), 3 (statutory settings are data), 4 (tests first), 5 (security), 6 (synthetic data), 9 (scope), 14 (documentation); the founder's decisions of 2026-12-09, 2026-12-10 and 2026-12-13 for bulk onboarding 3b (Q1 pay comes from the contract rate x operative share; Q5 "warning on import"; decision 3 "the warning on import stays"); `docs/plans/minimum-wage-verified-gate.md` item 4 ("the onboarding check reads the figure in force on the deployment date and warns when rate x operative share is below it").

## 1. What it does, in plain words

When the bulk onboarding workbook is **checked**, each guard on the GUARDS sheet who would be **paid below the statutory minimum wage** gets one **warning** on their row, in the same list as the other warnings and in the error report. It says what the guard would be paid in a full month, the floor and where it comes from (the site's state when the rule has an amount for it), the exact shortfall to the kobo, and the rule version. It never blocks the upload, the check or the posting, and it never changes any pay. The pay-run warning (#392) will say the same thing again at the first payroll; this one lets the uploader fix the rate **before** anyone is on a payroll.

## 2. What exists today (read on 2026-12-17, not assumed)

- **The checker is pure.** `validateOnboarding(parsed, reference)` (`src/lib/bulk-onboarding/validate.ts`) takes the parsed workbook and a plain `ReferenceData` and returns issues (sheet, row, field, severity, code, message). `loadReference` in `src/server/services/onboarding-batch.ts` reads the company's clients, contracts, sites, employees, grades, PFAs, structures and payroll rule, scoped to the company. It loads **no contract rates, no site states and no minimum wage rule**.
- **Issues are stored as rows** (`OnboardingIssue`: sheet, row, field, column, severity, code, message) and shown on the upload's page and in the error report CSV. A warning does not stop the batch becoming READY. **No schema change is needed for a new code.**
- **How a guard is paid (Q1):** with no personal gross the pay is the contract rate for the contract and grade in force on the day, times the operative share (the rate's own share, else the contract's, else the company default of 70). `rates.ts` does this with the shared `splitAgreedRate(agreedRate, share)` (exact kobo, round half up once). A personal gross (`gross_override` on the GUARDS sheet) replaces it, once a second person approves it.
- **The pure floor code already exists** (`src/lib/minimum-wage.ts`): `floorFor(rule, {state, category})`, `countedPayKobo`, `isBelowFloor` (strictly below), `ruleInForceOn`. The company's rule is read by `minimumWageRuleInForce` / `minimumWageRuleToInput`, and whether it is signed by HR and Finance by `minimumWageVerdictFor` (added in #392). The pay-run warning is the working precedent for the sentence and the "has not been verified" caveat.
- **The workbook's contract rates are not posted** (the founder dropped 3b-2: contract rates are entered by hand after the setup sheets are posted and the structures activated). So for a **brand-new client in the same workbook** no contract rate exists yet when the guards are checked. For a client whose rates exist, they can be read.
- **After the setup sheets are posted the batch cannot be checked again.** The guards are therefore checked either in the same upload (new client: no rate yet) or in a **later upload** that carries only GUARDS rows for clients and sites already in the company (rates exist). The later step that posts the guards (3b-4) must call the same check again with the data held then.
- **What the GUARDS row carries:** client code, site code, grade, deployment date, status, exit date, optional `gross_override` with a reason. The site's state is on the SITES_QUOTA sheet (new sites) or on the stored site (existing ones). The SALARY_STRUCTURE sheet's `gross_monthly` is a **standard gross for reference only** (Q1) and is not used as pay.
- **The minimum wage rule lists categories by code, and the sheet gives the grade by name.** A name-to-code lookup is needed.

## 3. Design

1. **A new pure file** `src/lib/bulk-onboarding/wage-floor.ts`: given one guard's facts (the pay in kobo, the grade code, the site's state) and the rule, return a warning or nothing. It reuses `floorFor` and `isBelowFloor`; it holds no figure, no float and no database. The pay is worked out in the checker with the shared `splitAgreedRate` (no second implementation of rate x share).
2. **`ReferenceData` gains optional fields** (so every existing test and caller is unchanged): the company's minimum wage rules (as the pure shape, with whether each is verified), whether the requirement applies, the company's contract rates (contract, grade code, agreed rate, share, dates), each contract's share, the default share, each existing site's state and contract, and a grade name to code map. `loadReference` fills them with company-scoped reads only; **no number is hard-coded**.
3. **In the GUARDS loop**, after the existing checks, one new check per guard row:
   - **Skipped** when the requirement is switched off, no rule is in force on the judged date, the status is Exited or the exit date is before that date, the staff number is already in the company (the row only updates that person; their pay is not set by this workbook), or the grade has no code.
   - **Pay (full month, never a part month):** the personal gross when `gross_override` is filled and valid; otherwise the contract rate in force x the operative share, when the company already holds that rate for the site's contract and the grade.
   - **No rate held yet:** nothing is warned (the missing-rate error belongs to the rest of 3b-3). The upload's summary counts how many guards could not be compared and says why (section 3.5).
   - **Floor:** `floorFor` with the site's state and the grade code. A grade the rule does not cover is skipped. **Strictly below** the floor warns; equal does not.
   - **Rule with counted components:** pay is whole-gross for the current rule. If the rule names components, the import cannot split the pay without building the structure, so the row is **not checked here** and the summary says so; the pay-run warning checks it at the first calculation.
4. **The sentence** (code `BELOW_MINIMUM_WAGE`, severity WARNING, sheet GUARDS): the client, grade and site, the full-month pay and how it is made ("rate x 70%", or "personal gross override"), the floor and its state, the exact shortfall, the rule version, "This is a warning only: nothing is posted or changed by it." It adds the rule's exemptions note when there is one, and "This figure has not been verified." when HR and Finance have not signed that exact rule (a client still being onboarded usually has an unverified rule, so the caveat will often show).
5. **A coverage line in the upload's summary** (stored JSON, no schema change; one line on the upload's page): "Minimum wage: checked N guards against rule v... ; M could not be compared (no contract rate held yet); K not checked (the rule names counted components)", or "not checked: no rule in force" / "switched off". This keeps a silent gap from looking like a pass, without adding an issue row per guard.
6. **The judged date (question 1):** the later of the deployment date and today (WAT), so a guard deployed years ago is judged by the floor they will be paid under now, and the rate in force on that date is used.
7. **No block, no tick, no pay change.** Posting is unaffected. The warnings stay stored with the batch so the later activation step (3b-5) can list "wage-floor warnings outstanding".

## 4. Tests first (they must fail before the code exists)

- **Pure unit tests** (`wage-floor`): below, equal (not below), one kobo below, exact shortfall; state amount replaces national; a grade the rule does not cover is skipped; an Exited guard is skipped; an existing employee is skipped; the sentence has the version, the state, the shortfall and "warning only"; "not been verified" only when unverified; exemptions note shown; no float arithmetic and no figure in the file.
- **Golden cases** (invented figures: floor 70,000.00; Lagos 85,000.00; share 70%): rate 95,000.00 x 70% = 66,500.00, short 3,500.00; rate 100,000.00 x 70% = 70,000.00, no warning; Lagos site, rate 120,000.00 x 70% = 84,000.00, short 1,000.00; personal gross 60,000.00, short 10,000.00; a rate whose own share is 80%.
- **Checker tests with a plain `ReferenceData`:** override beats rate; no rate held means no warning and a counted "could not compare"; a rate not yet in force on the judged date is not used; the later-of-two-dates rule; no rule or switched off gives no warning and the right summary line.
- **Integration (real service, isolated company):** `loadReference` reads only that company's rule, rates and sites (a second company with a lower floor and different rates changes nothing: tenant isolation); a real upload and check produces the warning on the right row, appears in the error report and the issue list, and the batch is still READY with no errors; the summary line is stored; no personal identifier (NIN, account number) appears in the message.
- **Guards that must stay green and unchanged:** every existing onboarding test (their companies hold no minimum wage rule, so nothing new is raised), the golden datasets, the pay-run warning tests.
- **Break-it runs (each must fail a test):** use the agreed rate instead of rate x share; treat equal as below; use the state of residence instead of the site's; read another company's rate; do not skip existing employees; ignore the switch-off.

## 5. Steps

1. Tests (pure and checker) written first, run, shown failing. One commit with the pure file.
2. `ReferenceData` fields, the checker call, `loadReference` reads, the summary line, integration tests. One commit.
3. The one-line display on the upload's page, release note, explain-back note (this is a pay-related check, so an explain-back note with a worked example). One commit.
4. Full suite, typecheck, eslint, break-it runs, and a browser check on a private database (upload a synthetic workbook for a client whose rates exist; see the warning, the error report and the summary line).

## 6. What it does NOT do

No change to pay, tax, pension, employer cost or any bank file; no change to the payroll engine; no migration; no new permission; no block, no tick and no bypass; no per-guard "no rate" error (that is the rest of 3b-3); no posting of anything; no pay-run change (#392 stands); no machine reading of exemptions.

## 7. Security, data and risk

- Reads and writes are scoped to the uploader's company (a cross-company test). The message holds pay figures and the client, grade and site, **never** a NIN, an account number or a PIN.
- Money is whole kobo through the shared money code; the floor and every amount come from data (rule 3).
- **Risk:** an unverified rule in an onboarding client warns with the caveat; that is intended. **Risk:** a guard on a rate entered later will not be compared at the first check; the summary line and the check at posting cover it. **Risk:** the existing onboarding tests count warnings; companies in those tests hold no minimum wage rule, so nothing new appears. I will prove it by running them unchanged.

## 8. Founder's answers (2026-12-17: "Accept all six recommended")

Each answer is the recommendation that was put to the founder, accepted as written. The design in section 3 already follows them.

1. **Which date decides the floor and the rate? ACCEPTED:** the **later of the deployment date and today**, because a guard deployed in 2023 is paid under today's floor, and before the first rule date there is no floor at all. (The founder's earlier words were "the deployment date"; this refines them.)
2. **A rule that names counted components. ACCEPTED:** the import does not check it, says so in the summary, and the pay-run warning checks it at the first payroll. Building the salary structure split inside the import is a much larger change and is not done.
3. **Show a guard's personal gross in the warning sentence? ACCEPTED: yes.** The uploader typed it and needs it to fix the row; the report is as sensitive as the uploaded file itself and is kept per company.
4. **Rows for people already in the company (the file would update them). ACCEPTED:** skip the wage check, since this workbook does not set their pay.
5. **A new client's guards in the same workbook have no contract rate yet, so no warning can be raised at that check. ACCEPTED:** accept this, show it in the summary line, and rely on the check at posting and the pay-run warning. The workbook's own billing rate is not used (the founder said it is not pay).
6. **A tick before posting? ACCEPTED: no.** Keep it a plain warning stored for the activation step; the gate and the pay-run warning already cover it.

## 9. Findings for the list

- The 3b-3 piece "no contract rate = error row" is not built, so without it a guard with no rate looks clean at the import.
- After the setup sheets are posted a batch cannot be checked again, so guards for a new client need a second upload; worth stating on the upload's page.
