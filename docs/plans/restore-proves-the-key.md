# A restore test that proves the encryption key opens the backup

Plan written 2026-12-23. All three recommendations in section 7 were accepted the same day, and it was built as described: see restore-proves-the-key-explain-back.md.

## 1. The problem

Bank account numbers, tax IDs and pension PINs are sealed with keys that only `FIELD_MASTER_KEY_V<n>` can unlock. A backup holds the sealed numbers, not that key.

- `npm run db:restore-check` restores a backup and checks the ledger and the row counts. It does not look at sealed values, so it passes with a missing or wrong key.
- The Launch Checklist item added in #447 shows the key as done when it is well formed. A well-formed but wrong key also shows as done.

So the first sign that the offline copy of the key is wrong could be after the server is lost.

## 2. What to build

**One shared check.** Given a company's stored keys (`OrganizationDataKey` rows), try to unlock each with the master key in the environment. Report counts and company names only, never a key or a number. Keys marked destroyed are skipped and counted.

**In the restore check.** After restoring into the scratch database:

1. Unlock every company key in the restored copy.
2. For each company, open one sealed value from each sealed column that has one. Nothing opened is printed or kept.
3. Any failure ends the restore check as FAILED (exit 1), saying how many keys opened out of how many.
4. A backup with no company keys says "nothing is sealed yet, so the key was not tested" and passes as today.

To test the offline copy, not the server's own, run it on a machine where the environment is set from that copy. `docs/going-live.md` will say so.

**In the Launch Checklist.** The key item also unlocks the company keys of the bureau and its clients. If any does not open, it is not done. If there are none yet, it says so.

## 3. What changes

| File | Change |
|---|---|
| `src/lib/data-key-check.ts` (new) | The shared check: rows and environment in, counts out |
| `src/server/services/field-keys.ts` | Uses the same unlocking step, so the two cannot disagree |
| `scripts/db-restore-check.ts` | Runs the check on the restored copy |
| `src/lib/launch-readiness.ts`, `src/server/services/launch-readiness.ts` | The key item uses the result |
| `docs/going-live.md`, release notes | How to test with the offline copy |

No migration. No new dependency. Nothing is written to any database.

## 4. Tests, written first

- Right key: every company key opens.
- Wrong key: none opens, and the result says how many.
- No key set while company keys exist: fails.
- No company keys: "not tested", not a failure.
- A sealed value moved to another row: that column fails.
- No output contains a key or a number.
- Checklist: done with the right key, not done with another well-formed key.

## 5. Worked example

A backup holds keys for 4 companies. The offline copy of the key was copied wrongly: one character differs, and it is still 32 bytes.

- **Today:** the restore check says "passed", and the checklist says the key is set.
- **After:** the restore check says "0 of 4 company keys opened" and FAILED. The checklist item is not done.

## 6. Risks and what this does not do

- This is key handling, so it needs your go and an explain-back note. A mistake in the shared unlocking step could stop the app reading sealed values; the existing sealing tests cover that path and must pass unchanged.
- It opens sealed values in memory during a restore test, on the machine running it.
- It cannot tell that a second copy of the key exists anywhere.
- It does not convert numbers saved before sealing (`docs/plans/d8-backfill.md`).

## 7. Questions for you

My recommendation is yes to all three.

1. Should a wrong or missing key make the restore check fail, not just warn?
2. Should the Launch Checklist also test the key against the stored company keys?
3. Go to build, tests first?
