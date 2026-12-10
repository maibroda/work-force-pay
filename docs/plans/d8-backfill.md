# D8: sealing the numbers that are already in a database (the back-fill)

Plan only, 2026-12-10. Nothing here is built, and no database was touched (read-only queries on the development and test databases). Needs the founder's decision on the two questions in section 6 before anything is built or run.

## 1. Task restated
Since #331 and #332 every NEW write of an account number, tax ID or pension PIN is sealed (employees, payroll records, payment lines, and the old/new values inside change requests). Rows written BEFORE that are still plain. The back-fill is whatever turns those into sealed rows, so that "bank numbers are never stored in plain text" is true of the whole database. Touches: D8 decision 3 (bank numbers never plain), CLAUDE.md rule 5 (field-level encryption) and rule 7 (migrations and data rewrites need a backup and the founder's approval).

## 2. What exists (read, not changed)
- **Plain rows that exist today** (development database `workforcepay`, read-only count): Employee 139 account numbers, 139 tax IDs, 140 pension PINs; PayrollRecord 349 / 349 / 352; PaymentTransaction 135 account numbers; EmployeeChangeRequest 0. None is sealed. All of it is synthetic demo data (DSS, Acme, Northern Guards, ThreeRoots). The development database is also still missing the D8 migration (171 migrations applied, `OrganizationDataKey` does not exist there), so it cannot hold a sealed number or a company key yet.
- **The test database** is re-seeded on every test run through the sealing hook, so it is already sealed. No action.
- **Production / any real customer database: none exists.** "Nothing has been deployed yet: no host has been chosen" (release notes). So no real person's number is waiting to be sealed.
- **Nothing in the database blocks a rewrite:** no trigger on Employee, PayrollRecord, PaymentTransaction or EmployeeChangeRequest (the only triggers nearby guard payroll-run approval). No stored fingerprint covers these numbers: the period close and the audit seal do not hash them, and the audit log holds the last four digits only. So rewriting the columns does not break any checksum or seal.
- **The read side already copes with a mix.** A plain value reads as it is, a sealed one is opened; the duplicate check and the account search still look at the plain number as well as the hash, for exactly this reason (`change-requests.ts` `conflictFor`, `employees.ts` search).
- **Backups:** the one backup file (`backups\workforcepay-20261210-065822.dump`) holds plain numbers (and the flagged person's details). A backup never holds the master key, so a restored sealed database also needs the key.

## 3. The two ways to do it
**Option A, reseed the development database (recommended).** Apply the D8 migration to the development database (needs your go), then reseed it from `main`: the seed writes through the sealing hook, so every number comes out sealed. It is the route used for the DSS clean-up on 2026-12-10. Cost: anything you typed into the development database by hand since then is lost. Steps: 1) back up and restore-check (as before); 2) apply the D8 migration, additive, rehearsed up-down-up on a copy; 3) reseed; 4) scan: zero plain numbers in the three tables and the change-request values; 5) ledger check on every company; 6) open a payslip, a bank file and an employee page in the app and compare them with the same pages before. No new code.

**Option B, a back-fill script (only if some database holds data you must keep).** `scripts/backfill-sealed.ts`, designed so it can be rehearsed and cannot do harm:
1. Dry run is the default: per company, table and column it counts the plain values and proves the keys work (seal and open a value in memory); it writes nothing.
2. `--apply` refuses to start unless: the database name given on the command line matches the one in `DATABASE_URL`; a backup file given with `--backup` exists, is under an hour old and has been restore-checked; the master key for that environment is present.
3. One company at a time (`--company`), rows in batches of 500, each batch in one transaction. Each row is changed only if it still holds the plain value that was read (compare and set), so a person changing their details at the same moment is never overwritten; those rows are counted as skipped and picked up on the next pass. Re-running is safe: it only selects rows that are still plain.
4. Each sealed value is opened again inside the same transaction and compared with the plain original; any mismatch rolls the batch back and stops.
5. On an employee it also writes the keyed hash and last four (`accountNumberHash`, `accountNumberLast4`, `taxIdHash`, `pensionPinHash`); inside a change request it seals each listed key (`SEALED_JSON`).
6. Output is counts and row ids only, never a number. One audit entry per company (counts only).
7. After it: a scan that no plain value is left; the payroll bank file and the payslip of every locked run are compared before and after on the rehearsal copy and must be identical.
Rehearsal on a fresh restore of the development database first, then the real one.

## 4. What the back-fill does NOT cover, and what comes after
- **The old backup** holds plain numbers. Once the sealed database has been verified and a post-sealing backup has been restore-checked WITH the key, delete the old dump (and any copy), and say so.
- **Cleanup after every database is sealed:** remove the "or the plain number" fallback in the duplicate check and the account search. 
- **A database rule (optional, migration, needs your go):** a CHECK constraint on the three tables saying the column is empty or starts with `enc:v1:`, added unvalidated, validated after the back-fill. Then the database itself refuses a plain number, whatever writes it. Cost: the tests that simulate an old row by writing a plain number with SQL would need to switch the constraint off for that test.
- **Company accounts** (`Vendor`, `BankAccount`, the paying bank's debit account) are outside the rule so far.

## 5. Security, risks, and what could go wrong
- Plain numbers pass through memory during the back-fill (Option B) and, for Option A, only in the seed. Nothing is logged. The script, if built, is a critical module: explain-back note and your review.
- A wrong or missing master key: every step fails closed, nothing is written plain. A company's data key made during a rehearsal on a copy is not the key of the real database: a rehearsal copy must never be pointed at the real database's backups, and the rehearsal key must never be used for real data.
- Losing the master key after the back-fill loses the numbers for good (by design). The production key store with two-person escrow and a tested restore (your D8 decision) must exist BEFORE any real data is sealed; this is the gate for the first real customer, not for the development database.
- Not done and not planned here: a "destroy key" action (crypto-shredding on a company's exit) needs its own plan and approval.

## 6. Questions for the founder
1. **Does any database other than the development one hold data you need to keep** (for example a copy you demonstrated from, or anything with real staff)? If not, Option A is enough and no script is built; if yes, which, and I build Option B.
2. **Do you want the database rule (the CHECK constraint) as a later step,** so a plain number can never be stored again even by mistake? It is additive and reversible, but it needs a migration and your go.
And, as before: your go to apply the D8 migration to the development database (needed in both options), and whether to delete `backups\workforcepay-20261210-065822.dump` now or after the sealed state is verified (recommended: after).

## 7. Suggested next step
Answer questions 1 and 2. With "Option A" I take the backup, rehearse the migration on a copy, and ask for the go to run it on the development database; with "Option B" I build and rehearse the script first.
