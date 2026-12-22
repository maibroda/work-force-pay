# Plan: keep people's email addresses out of the audit log

Written 2026-12-22. Documentation only: nothing is built, no database was touched. It waits for your answers in section 4 and a "go".

## 1. What is wrong (checked in the code on main, 2026-12-22)

The audit log is append-only and sealed: nobody can erase a row, and that is the point. Your decision of 2026-11-19 (and project rule 5, "masked in logs") is that it must therefore never hold a person's own details, only the NAME of the field that changed. Employee records already follow this (`src/lib/audit-mask.ts`). Four places that handle sign-in users do not: they write the person's email address into the log.

| # | Where | Audit action | What is stored now | What I propose to store |
|---|---|---|---|---|
| 1 | `users.ts`, the add-a-user screen | `USER_CREATE` | the new user's email and role | role, and the field names `name`, `email`, `role` |
| 2 | `portal.ts`, invite a client user | `CLIENT_USER_INVITE` | the invited user's email and role | the same as 1 |
| 3 | `security.ts`, an administrator removes someone's two-factor | `TWO_FACTOR_RESET` | the person's email (the reason is kept, and is already required) | the field names that were cleared, no email |
| 4 | `launch-readiness.ts`, the test email on the launch checklist | `LAUNCH_TEST_EMAIL` | the address it was sent to, and whether email is live | only whether email is live |

Things I checked so the change is safe:
- **Nothing reads these emails back.** No screen, report or alert uses the email inside these four entries. The Audit report prints the old and new values as text, so after the change it shows role and field names instead of an address.
- **Existing tests do not depend on it.** Three tests touch these actions (`client-portal`, `two-factor-requirement`, `launch-readiness`); they count rows or check the reason, never the email.
- **The new platform-administrator tool (#433) already does it the right way** (field names only, with a test that fails if an email appears). This plan brings the older code in line with it.

What this plan does NOT change: the acting person's name, which every audit row carries by design ("who did it"), and the network address kept with each row. Those are the accountability record, a separate question.

## 2. The plan

**Step 1, going forward (this build).** The four changes in the table. No database migration, no new permission, no screen. New rows are sealed as usual; the seal chain is unaffected because only newly written rows change.

**Step 2, a guard so it cannot come back.** A unit test that reads every audit call in the code and fails if one puts an email-like value into its old or new values (a list of field names such as `["name","email"]` is allowed, that is the point). A runtime block inside the audit function is NOT proposed: it would sit on the payroll path, and a mistake there would stop a payroll step instead of a test.

**Step 3, rows already written (separate, later, only if needed).** The system has one sanctioned way to change old audit rows on purpose: the redaction function (`redactAuditRows` in `audit-seal.ts`). It needs the settings permission, a written reason, one organization at a time, and writes its own sealed `AUDIT_REDACTION` entry listing every changed row, so the integrity check accepts exactly those changes and nothing else. A small script could use it to blank the email in old `USER_CREATE`, `CLIENT_USER_INVITE`, `TWO_FACTOR_RESET` and `LAUNCH_TEST_EMAIL` rows. It would run as a dry run first (counts only) and only against a database you name. I know of no production database with real users in it today (the hosted Supabase database stays untouched until you say whether it is real), so I would not build step 3 until there is something to clean.

## 3. Tests (written first, each fails before the change)

- One integration test per place, using a distinctive synthetic address: create the user, invite the client user, reset the two-factor, send the launch test. Each checks that the stored audit entry, as text, does NOT contain the address, and DOES contain the role or the field names (the log stays useful).
- The unit test from step 2, plus a check that the test itself fails if an email is put back (I break each place on purpose and show the failure, as I did for #433).
- The existing tests for sign-in, portal invites, two-factor and the launch checklist run unchanged.
- Critical module: audit code is on the list that needs your "go" and an explain-back note; I will write that note with the build.

## 4. Questions for you

1. **Fix the four places going forward (step 1).** My recommendation: yes.
2. **Add the guard test (step 2).** My recommendation: yes, and no runtime block.
3. **Old rows (step 3).** My recommendation: leave them for now and build the clean-up only if you tell me a real database holds such rows. Or do you want it built now?
4. **Readability.** After the change, an auditor reading `USER_CREATE` sees a user id, not who. The user's page still shows who the id is. A later small change could show the user's current name next to the id in the Audit report, looked up when the report is opened and never stored, so it disappears when the person is erased. My recommendation: not now.
5. **Go.** The build waits for your yes on 1 and 2.

## 5. Risks and what I will not do

- Risk is low: no migration, no behaviour change except what the log says; the change is four lines plus tests.
- A reader who relied on seeing the address in the log loses it; they can still see the user in the user list while the account exists.
- I will not touch old audit rows, any production database or the hosted database, and I will not add a block inside the audit function.
