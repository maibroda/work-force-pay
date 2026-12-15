# Phase B, part 2: the error log (built and applied to the development database, 2026-12-15)

Source: `docs/plans/structured-errors.md` ("NOT in this slice: error log for administrators") and the founder's decision of 2026-12-15: **GO for the migration, with a verified backup first, preserving existing error logs and historical records; development database only.** One migration, `ErrorLog`.

## What exists today (checked)
There is **no error table**. What is called an error log is (a) one JSON line per event to stdout through `src/lib/logger.ts`, (b) Sentry reports for unexpected faults (outside the database), and (c) the audit log, which records what people DID, not what failed. This migration adds a table and **changes none of those**: no existing row, table, log line or Sentry report is touched. Nothing is deleted anywhere, and the new table deletes nothing either (see retention).

## What this adds
Every time a server action fails inside `act()` for a signed-in person, one counted row is recorded for administrators to read at **Settings, Error log**: what kind of problem, its code and title, where it came from, how often, who hit it, when first and last.

**No free text is stored, by construction.** A business error's message can contain a person's name, an employee number or an amount, so the message is never saved. A row holds: `kind` (BUSINESS, INPUT, DUPLICATE, PERMISSION, UNEXPECTED), `code` (the structured problem's code, or UNCLASSIFIED), `title` (the fixed title of that problem), `source` (the action file, for example `payroll.ts`), `permission` (the permission the action needed), `fingerprint` (a short one-way hash of the message with digits and quoted text removed, so repeats of the same wording group together without the wording being recoverable), `detail` (for an unexpected fault only: the error's class name and, for a database error, its code, for example `PrismaClientKnownRequestError P2003`), and `count`.

- **One row per person, per fingerprint, per UTC day**, with a count and first and last seen. A loop that fails ten thousand times in a day is one row with a count, not ten thousand rows.
- **Never breaks an action.** Recording happens after the result is decided; if it fails, the failure is swallowed (and logged to stdout) and the action returns exactly what it would have.
- **Only after sign-in and a permission pass.** A failure before a session exists, or a permission refusal at the gate, is not recorded here (failed sign-ins are in the failed-login audit; refusals at the gate are not "errors"). Stated, not hidden.
- **Read by** `audit.view` (the same people who read the audit log), scoped to their own company. Writing is only through `act()`; there is no edit or delete in the app.
- **Retention: none in this slice.** You said to preserve records. Rows stay until you decide a retention period (my earlier suggestion was 90 days). One row per person per wording per day keeps growth small; a purge is a separate, deliberate decision.

## Migration (additive, reversible)
`20270219090000_error_log`: one new table `ErrorLog`, a unique index (company, person, day, fingerprint), an index (company, last seen), a foreign key to `Organization` (restrict), and CHECK constraints (count at least 1; kind in the five values). No existing table is altered. Down: `DROP TABLE "ErrorLog"` and delete its history row. No data to preserve (the table is new); the down SQL refuses to run if the table holds rows, so a record is never dropped silently.
**Procedure:** fresh backup and restore check immediately before applying to the development database (the founder's condition); rehearse up, down, up on a scratch copy restored from that backup; apply to development only; verify counts afterwards.

## Tests first
Unit (`tests/unit/error-log.test.ts`): the entry never contains the message; wording classes group, different wordings do not; digits and quoted text do not change the fingerprint; kinds map from codes; unexpected faults keep only class name and code. Integration (`tests/integration/error-log.test.ts`): a failing action records one row, a second failure the same day adds to its count; another person or day is another row; other companies never see it; a success records nothing; recording that fails does not change the result; the stored row holds no part of the message; reading needs `audit.view`; nothing outside the table changes.

## Not in this slice
A purge or retention rule; recording gate refusals and pre-session failures; an alert when a code spikes; linking a row to Sentry.

## Built (2026-12-15)
As planned, with these corrections found by the tests: the stored title comes from the problem CODE alone (a classified problem's own title can be built from the message, which stored a name in the first version); a code that is not a plain upper-case identifier is stored as UNCLASSIFIED; an unexpected fault is told apart by the hash of its real message, not the generic text the person sees; a refusal raised inside an action (after sign-in) is recorded as a permission problem. Files: `src/lib/error-log.ts`, `src/server/services/error-log.ts`, the hook in `src/app/actions/_run.ts`, the page `/settings/error-log`, the migration. Migration applied to the development database only, after backup RP9 (`workforcepay-20261215-175340`, restore check passed), rehearsed up, down (guarded), up on a scratch copy with no drift. Down SQL: `docs/plans/error-log.md` section above and the guard in the rehearsal (drop only while empty).
