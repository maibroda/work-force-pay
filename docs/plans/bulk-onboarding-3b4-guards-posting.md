# Plan: bulk onboarding 3b-4, posting the guards (the GUARDS sheet)

Written 2026-12-18. **Documentation only. Nothing here is built, no migration is written or applied, and no pay figure changes.** This is a critical module (it creates employees, deployments, bank-detail requests and pay proposals, and sits in front of pay), so under CLAUDE.md nothing is built until the founder says "go" on this plan, and the migration needs a separate "go". It refines slice 3b-4 of `docs/plans/bulk-onboarding-3b-staff.md` against the code as it is today (read on 2026-12-18, not assumed).

Requirement IDs: CLAUDE.md rules 1 (no second implementation), 2 (money), 4 (tests first), 5 (security), 6 (synthetic data), 7 (migrations), 8 (feature flag), 9 (scope), 14 (documentation); the founder's decisions of 2026-12-13 (section 0 of the 3b plan, items 4, 5, 7, 8) and 2026-12-18.

## 1. What exists today, and what does not

| Piece | State today |
|---|---|
| Checking the GUARDS sheet (errors, warnings, wage floor, possible duplicate, fixed-amount-with-override, **no contract rate** as a warning) | Built and merged (3b-3 parts 1 and 2). Posts nothing. |
| Posting the **setup** sheets (clients, contracts, sites, quota, structures) | Built (`postOnboardingBatch`, `src/server/services/onboarding-post.ts`): claims the batch, re-checks the file, one transaction per client, a ledger row per record (`OnboardingPostedItem`), resumable after a failure, ends `SETUP_POSTED`. A different person from the uploader must post. |
| Status `ONBOARDING` on an employee, and the pay run skipping it | Built (`EmployeeStatus.ONBOARDING`; `payroll.ts` selects `status: { not: "ONBOARDING" }`; the status can be set or cleared only by the workbook and by activation, `employees.ts`). |
| A pay-rate proposal with an end date and source `ONBOARDING_OVERRIDE` | Built in the schema (1a). |
| Creating an employee and a deployment inside a transaction | `createEmployeeInTx` (`employees.ts`) and `deployInTx` (`operations.ts`, not exported yet). `createEmployeeInTx` always generates the number, writes bank details straight onto the employee, and records a gross as a pending proposal. |
| Maker-checker for bank details | `EmployeeChangeRequest` (kind BANK) and `approveChange` (`change-requests.ts`); the person who made the request cannot decide it. |
| Posting the **guards** | **Not built.** No batch status for it, no ledger kinds for employee or deployment, no shift mapping, no staff-posting switch, no supplied staff number handling. |
| Activation (ONBOARDING to ACTIVE) | Not built (3b-5). |

## 2. What this slice would do

Posting the guards is a **second step on a batch whose setup sheets are already posted** (`SETUP_POSTED`). It never touches the setup sheets again.

1. **Pre-flight, before anything is made.** Re-read the file and the company's data now (the clients are posted, so their contract rates can be entered by hand by now). Refuse the whole step, naming rows and columns only (never a full NIN, account number or name), when any of these hold:
   - a guard has **no contract rate in force for the client and grade and no personal gross** (this is the refusal that the 3b-3 warning promised; today it is only a warning);
   - a guard on a "Rotating" site has **no shift mapping**;
   - a supplied staff number has the wrong format, or already exists in the company, or appears twice in the file;
   - an exact NIN or bank-account duplicate of someone in the company (D8 hashes; same company only);
   - the file no longer passes its check, or the batch is not `SETUP_POSTED`, or the poster is the uploader.
2. **Post per client** (same shape as the setup posting, so it resumes the same way): for each guard, `createEmployeeInTx` (extended, not copied) then `deployInTx`, status `ONBOARDING`, one ledger row per employee and per deployment. A failure stops at that client with nothing made for it and the batch can be posted again; the guards already posted are skipped.
3. **Nobody is paid by this step.** Every guard lands as ONBOARDING, which the pay run already skips, so a half-posted batch pays nobody. A named person activates them later (3b-5).
4. **Reconciliation:** rows in the file, made, already there, refused, with counts per kind and reasons only; the batch ends `STAFF_POSTED` only when it balances.

## 3. The specific rules (founder decisions, with how each is met)

- **Bank details (decision 4).** The employee is created **without** bank details. The bank name, account number and account name from the file become one `EmployeeChangeRequest` (kind BANK, PENDING) per employee. A second person approves each one, one employee at a time, through the existing queue. **Gap to close:** the existing rule only stops the person who made the request from deciding it. Here the requester is the poster, so the **uploader** could approve. The new rule: neither the uploader nor the poster of the batch may approve a bank request that came from it. This needs the request to be traceable to the batch (see question 4).
- **Personal gross (decision 8).** A gross override becomes a pending pay-rate proposal (`ONBOARDING_OVERRIDE`) with a **mandatory end date**, approved by someone else; until approved the guard is paid the contract-rate amount. **Gap found:** the GUARDS sheet has `gross_override` and `override_reason` but **no expiry column**, so today no workbook override can carry the mandatory expiry. See question 2.
- **Supplied staff number (decision 5).** Blank means generated by the counter (as today). A supplied number must match the company's format, must not exist, moves the counter on where needed, and never overwrites. The counter move must be **atomic** (a conditional update, never read-then-write) and is **proved with a concurrency test**: two batches posting at once, and a manual add at the same time, never give the same number. `createEmployeeInTx` is extended with an optional supplied number (rule 1: one creation path).
- **"Rotating" (Q3).** A mapping saved on the batch (site code to Day, Night or Full) before posting; the deployment is created with the mapped shift; the original label is kept in the ledger note; never auto-translated. Unmapped blocks the step.
- **Fixed-amount structure with a personal gross** stays an error at check (built), and is re-checked at posting.
- **Least privilege (decision 7).** Posting the guards needs `onboarding.post` (a different person from the uploader), plus the rights the employee and deployment creation need (`employee.create`, `deploy`; to be confirmed in the read step). The Payroll Administrator does not gain `client.manage`.
- **Switch (rule 8).** Posting the guards sits behind a per-company switch, default OFF.

## 4. Migration impact (to be written only after the founder's "go" on the migration; additive, with a `down.sql`; dev database only, after a verified backup)

- `OnboardingBatchStatus`: add `STAFF_POSTING`, `STAFF_POST_FAILED`, `STAFF_POSTED`.
- `OnboardingPostedKind`: add `EMPLOYEE` and `DEPLOYMENT`.
- `OnboardingBatch`: add a shift-mapping JSON column (nullable) and the per-company switch (or reuse the existing one, question 5).
- Possibly a link from an employee change request to the batch (question 4).
- No data is changed; no existing row is touched; nothing is applied to the hosted Supabase database.

## 5. Tests first (each shown failing before the code)

1. A guard with no contract rate and no personal gross is refused at the step, nothing made (the promise of the 3b-3 warning); the same guard with a personal gross, or after a rate is added by hand, is accepted.
2. Pre-flight is all-or-nothing: one bad row means zero employees made.
3. A failure at the second client leaves the first client's guards posted and the second's untouched; posting again resumes and ends balanced.
4. Every posted guard is ONBOARDING; a pay run over the company pays none of them and writes no payment line for them.
5. Bank request: made PENDING, no bank details on the employee, no payment line; the uploader and the poster cannot approve; a third person can; approving writes the details.
6. Override: pending proposal with the end date; unapproved means the contract-rate pay; expired means the contract-rate pay again.
7. Staff numbers: blank generated; supplied valid accepted and the counter moves; wrong format, existing and duplicate-in-file refused; **concurrency**: parallel postings and a manual add never duplicate a number.
8. Rotating: unmapped blocked; mapped shift on the deployment; original label in the ledger note.
9. Same batch posted twice gives no second employee; the same person (exact NIN or account hash) already in the company blocks the step; same NIN in another company does not.
10. Tenant isolation, audit entries (ids and field names only, no NIN, account or name), and a masking test that no issue, summary or log repeats a full NIN, account number or PIN.
11. Time of a 5,000-row synthetic batch recorded before the limit is accepted (an employee write also writes audit and onboarding-task rows); above 500 rows runs as a background job.
12. Break-it checks for each rule above; files restored byte-identical.

## 6. Explain-back note outline (to be written with the build, for you to confirm)

In payroll words: after the setup is posted, a second person posts the guards. Each guard is created as **onboarding**, which means **nobody is paid from this step**. Each guard's bank details wait for a second person to approve, one at a time. A personal gross waits for approval and ends on a date. A guard whose client and grade have no contract rate and no personal gross stops the whole step with the row numbers listed, and nothing is made until it is fixed. A named person activates them afterwards (3b-5).

## 7. What this plan does NOT do

It writes no code and no migration, applies nothing to any database, and does not change any pay figure. It does not build activation (3b-5), rollback or retention (phase 4), opening balances (phase 5), or the employee CSV import (a separate plan, #409). It does not touch the hosted Supabase database.

## 8. Questions for the founder (each has my recommendation)

1. **One transaction per client or one for the whole batch?** Your earlier brief said all-or-nothing per batch; 3a posts per client and you said it stays. *Recommendation: per client, with the ledger, resumable, and the batch marked finished only when the reconciliation balances.* Because every guard is ONBOARDING and nobody is paid, a half-posted batch is harmless, while one transaction holding up to 5,000 guards cannot resume and holds locks for a long time. If you want a single transaction, the 5,000-row time must be measured first.
2. **The expiry for a workbook override.** The Guards sheet has no expiry column. *Recommendation: add an "Override valid to" column (a template version change; workbooks on the old version are refused with the existing message), and make a gross override without a date an error at check.* The alternative is a fixed period (for example 12 months from the deployment date) with no column; I do not recommend it because it hides a pay decision in the system.
3. **A guard whose contract rate is missing at posting time.** *Recommendation: refuse the whole step (as in section 2), listing rows; nobody is posted until a rate is entered or a personal gross is given.* The alternative is to post the guards that can be paid and skip the rest; I do not recommend it because the workbook would then not match the reconciliation.
4. **Linking a bank request to its batch.** *Recommendation: add a nullable batch link on the change request (one small additive column), so the "uploader and poster cannot approve" rule is enforced in code and shown in the queue.* The alternative is no link and a note in the reason text, which cannot be enforced; I do not recommend it.
5. **One switch or two.** Posting the setup sheets and posting the guards are separate risks. *Recommendation: a second switch, default OFF, so the setup can be live while the guards are not.*
6. **Who may post the guards.** *Recommendation: the same rule as the setup: `onboarding.post`, a person other than the uploader; the Company Administrator is the only role holding all the needed rights.*

## 9. Findings for the list

- The change-request approval rule stops only the requester from deciding; it does not know about a batch's uploader (see section 3).
- `deployInTx` in `operations.ts` is not exported; the build exports it rather than copying it (rule 1).
- Whether a payment file or pay run handles an employee with no bank details cleanly (a finding or a refusal) is to be read before the build, not assumed.

## 10. Decided and built so far (2026-12-18)

- **Founder's answers (2026-12-18, "accept all six recommendations"):** (1) post per client, resumable, with a ledger, finished only when the reconciliation balances; (2) an "Override valid to" column, an override without a date is an error; (3) refuse the whole guards step when a guard has no contract rate and no personal gross; (4) a nullable batch link on the bank change request so neither the uploader nor the poster can approve; (5) a second per-company switch, default OFF; (6) the same posting rule as the setup. The build "go" for the first step was given on 2026-12-18; the migration still needs its own "go".
- **Built (first step, no migration), branch onboarding-override-expiry:** the "Override valid to" column and template version 1.1.0; the error for an override without a date; and three sanity checks that are my assumptions for the founder to confirm (a date before the deployment date is an error, a date already past is a warning, a date with no override is a warning).
- **Not built:** everything that needs the migration (the new batch statuses, ledger kinds, shift mapping, the switch, the bank-request link) and the posting itself.
- **Migration written 2026-12-18 on the founder's "go" for writing and testing only (branch onboarding-staff-posting-migration, not applied to the development database):** `20270224090000_onboarding_staff_posting`, additive, with a `down.sql` that refuses when the new shapes are in use. It matches section 4 plus one addition: seven `staffPost*` columns on the batch, because the setup step already uses `postedBy`, `postedAt`, `postAttempts`, `postSummary` and `postError` and the guards step must not overwrite who posted the setup. Applying it to the development database needs the founder's separate word after a fresh verified backup.
