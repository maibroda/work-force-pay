# D8: the script that seals numbers written before sealing

Built 2026-12-28, not committed. Option B of [d8-backfill.md](d8-backfill.md). Run on invented data in a private test database only.

## 1. What it does

It takes bank account numbers, tax IDs and pension PINs that are still plain and seals them, one company at a time.

Example: an employee's account number is stored as `0123456789`. After the run it is stored as `enc:v1:1:…`, the screen shows `0123456789` as before (to those allowed), the last four `6789` are kept beside it, and a duplicate check still finds it.

It covers `Employee`, `PayrollRecord`, `PaymentTransaction` and the old and new values inside a change request.

## 2. How it behaves

| Rule | Detail |
|---|---|
| Dry run is the default | Counts plain values and checks the key opens what the company already has. Writes nothing, and does not make a company key |
| Apply needs three things | The database typed again (on this machine its name; elsewhere `user@host/database`, because hosted databases often share a name); a backup file made within the last hour; the master key for that environment |
| The key must be the database's own | It must open this company's key, or, for a company with none yet, at least one key already in the database |
| One company, in batches | 500 rows to a batch, each batch all or nothing |
| Never overwrites a newer value | A row is changed only if it still holds the value that was read. Otherwise it is counted as skipped and picked up next time |
| Checked before it is kept | Each row is read back inside the batch and compared with what it held. Any difference cancels the batch |
| Safe to run twice | Only plain values are selected |
| Says no number | Output is counts. One audit entry per company per run, counts only, only when something was sealed |

## 3. Choices made in the design

- **It saves through the app's normal sealing route**, not raw SQL, so there is one way of sealing and the existing guard against raw writes is not touched.
- **Spaces at either end of a number are dropped**, as any new save does.
- **A value that is empty or only spaces is left as it is.** It is not a number, and saving it the normal way would clear it.
- **A read-back failure names the column and the row, never the number.** Any other unexpected error is reported by its kind only.
- **An employee's "last changed" date stays the same.** Sealing is not a change to the person.

## 4. Files

| File | What |
|---|---|
| `src/server/services/backfill-sealed.ts` | `planSealing` (dry run) and `sealCompany` |
| `src/lib/backfill-guard.ts` | The three conditions for applying |
| `scripts/backfill-sealed.ts` | The command: `--company`, `--apply`, `--database`, `--backup` |
| `.github/CODEOWNERS` | A line for the service |

No migration.

## 5. Tests

`tests/integration/backfill-sealed.test.ts` and `tests/unit/backfill-guard.test.ts`. All numbers are invented, and they run only against a private test database.

Not covered by an automated test: the command's own reading of its options and what it prints.

## 6. Limits

- It cannot tell whether a backup restores. That stays a separate step (`npm run db:restore-check`) before applying.
- **Losing the master key after a run loses the numbers.** The key must be kept in two places before this is run on anything real.
- It is one-way. Going back means restoring the backup.
- Company bank accounts (vendors, paying banks) are outside it, as in the original plan.

## 7. Choices confirmed

The founder took both recommendations on 2026-12-28: proof of a restore stays a step a person confirms, and a batch is 500 rows.
