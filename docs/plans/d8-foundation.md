# D8 foundation: field encryption, per-client hashes, masked display

Status: **D8-1 to D8-4 built (2026-12-10) on branch `d8-foundation`; see section 7. The rest is still plan.** Written 2026-12-10. It narrows `docs/field-encryption-plan.md` (the full proposal) to the part the founder ordered FIRST on 2026-12-09: key handling, an encrypt/decrypt helper, per-client HMAC hash columns and masked display. Key rotation, back-filling the old values and masking the audit log can follow. Bulk onboarding 3b (the staff) is built on top and must not store a NIN or a bank number in plain text.

## 1. Task restated

Make it possible to store a sensitive personal value (NIN, bank account number, later tax ID, pension PIN and ID-document numbers) so that a stolen database dump or backup cannot read it, while the application can still (a) show it masked, (b) check two people do not share one value, and (c) pay from it. Existing data is not touched in this step.

## 2. What exists (read, not changed)

- `docs/field-encryption-plan.md`: the full proposal and its four open decisions (key host, key per client, scope, account search).
- `src/lib/document-crypto.ts`: AES-256-GCM for stored files with a 32-byte key from the environment (`DOCUMENT_ENCRYPTION_KEY`). The same pattern (key from the environment, never in the repository, fails closed when missing) is reused here, but the document key is NOT reused for fields.
- `src/server/services/sensitive-access.ts`: the record of who looked at sensitive values (audit action `SENSITIVE_VIEW`). Reuse it for "reveal needs a role and a reason".
- Plain-text today: `Employee.accountNumber`, `taxId`, `pensionPin`; the same three on `PayrollRecord`; `PaymentTransaction.accountNumber`; `User.totpSecret`. There is NO NIN column on `Employee`. The staged onboarding file already holds NINs encrypted with the document key.
- The database client is a single `PrismaClient` in `src/lib/db.ts` (driver adapter), so a Prisma client extension is possible but untried here.
- The founder's D8 decision (2026-12-04): AES-256-GCM envelope encryption, a data key per client wrapped by a master key, a fresh nonce per value, key version stored with the value, HMAC-SHA-256 with a per-client key for exact matching, last four kept for display, no partial search, masked by default, reveal needs a role and a reason.

## 3. Proposed slices (each stops for "go"; slices 1, 3 and 4 are code only, slice 2 has a migration)

**D8-1. The pure library (no database, no migration).** `src/lib/field-crypto.ts`.
- Value format `enc:v1:<keyVersion>:<nonce>:<tag>:<ciphertext>` in the existing text column. A value without `enc:` is plain (old) and is returned as it is.
- Bound to its place: the company id and the column name (for example `org123|Employee.nin`) are mixed in as associated data, so a copied ciphertext fails in another company or column. I recommend NOT binding the row id: a batch insert would need every id known first, and the company and column already stop the useful swaps. Say if you want the row id too.
- `hashFor(orgKey, kind, value)`: HMAC-SHA-256 of the value after it is tidied (spaces, dashes, case), with a different derived key per company AND per kind, so one company's hash of a number says nothing about another's and a NIN hash is never comparable with a bank-account hash. `last4(value)` and `maskLast4(value)` for display.
- Tests first: round trip; one changed bit fails; wrong key fails; wrong company fails; wrong column fails; plain values pass through; an old key version still reads after a new one is added; the same number in two companies gives different hashes; spaces and dashes do not change the hash; the key never appears in an error message.

**D8-2. Key handling (one additive migration with `down.sql`, your separate go to apply).**
- `KeyProvider` with one implementation now: the master key from the environment (`FIELD_MASTER_KEY`, base64, 32 bytes, with a version). A cloud key service can replace it later without touching callers. This is your decision 1 below.
- Table `OrganizationDataKey` (company, key version, the encryption key and the hash key, each wrapped by the master key, status ACTIVE / RETIRED / DESTROYED, created, who). One ACTIVE row per company, made on first use. Destroying a company's keys is the "crypto-shredding" exit.
- Fails closed: if the master key is missing or wrong, anything that needs it errors loudly and is logged; it never writes plain text as a fallback and never returns blank.
- Tests: first use creates one key set; two concurrent first uses still give one; a rotated master key version still unwraps old keys; a retired key still reads; a destroyed key refuses; a company cannot read another's key rows.

**D8-3. Per-client hash and last-four columns (additive migration, can ride with D8-2).** Nullable columns on `Employee`: `ninEnc`, `ninHash`, `ninLast4`, `accountNumberHash`, `accountNumberLast4`, `taxIdHash`, `pensionPinHash`, with an index on (company, hash). Nothing existing is altered; old rows stay empty until a later back-fill. "Exact duplicate" and "possible duplicate" checks for onboarding and the ghost-worker check of the payroll-controls plan compare hashes, never plain values.

**D8-4. Masked display and reveal.** One display helper (`••••••1234`) used by the onboarding preview and batch screens first. Reveal reuses `sensitive-access.ts`: a permission, a reason of at least a sentence, and the audit entry. No partial search, no search by part of a number.

**Deliberately NOT in the foundation:** turning on encryption for the existing columns; the Prisma extension that decrypts on read everywhere; the back-fill; key rotation job; masking the old audit entries; TOTP secrets. These follow as D8-5 onward.

## 4. The problem that decides how 3b can store a bank number

Payroll copies the bank account number from `Employee` into every `PayrollRecord` and `PaymentTransaction`, and the bank file reads it from there (about 143 uses in 31 files). If 3b wrote an encrypted value into `Employee.accountNumber` before everything that reads it can decrypt, the next payment file would contain ciphertext. Two safe orders:

- **A (recommended).** Build D8-1 to D8-4, then a small D8-5: the Prisma extension that decrypts those three models' values on read (tolerant of plain), switched on and proven by a test that runs a whole payroll, bank file and payslip with an encrypted account number. Only then does 3b write encrypted bank numbers. The NIN has no existing readers, so 3b can store it in the new encrypted column at once.
- **B.** 3b stores the NIN encrypted and holds the bank details in the encrypted staging file until D8-5 exists; staff are then posted without a bank account and the account is added by the normal, approved bank-detail change. Slower for the user, no extension needed first.

Risk to prove early: I have not yet shown that a Prisma result extension also decrypts values loaded through nested `include`s. A one-hour spike with a test comes first in D8-5; if it fails, the decrypt moves into the few services that read these fields.

## 5. Migrations, security impact, risks

- D8-2/D8-3: additive only (one table, nullable columns, indexes), reversible by `down.sql`; tested on the test database; applied to development only on your go.
- Security: closes plain-text storage for new values; no new permission; reveal is permissioned and logged. It does NOT protect against someone who can run the application, only against a stolen dump or backup.
- **Losing the master key loses the data for good.** Before any real data is encrypted: the key is stored in two places you control, and the restore check is rehearsed with the key. Development and test keys are generated per environment and never committed.
- Synthetic data only in every test and fixture.

## 7. The founder's decisions of 2026-12-10 and what was built

**Decisions ("D8 recommended", with these rules).** (1) The master key stays OUTSIDE the database, the repository, backups and logs, and every environment has its own key. The development key is a labelled, git-ignored secret and guards synthetic data only. Production uses a secrets manager or key store with two-person offline escrow and a tested restore. (2) Each sealed value is bound to the company, table, column AND row id, and the row id is made before sealing. (3) Bank numbers are never stored in plain text. (4) D8-1 to D8-4 first; rotation and back-fill later.

**Bank numbers in 3b: order A, with a guard.** Order A means 3b writes a bank number only through `protectValue` and only after D8-5 (decrypt on read) has been proven by a test that runs a whole payroll, bank file and payslip with a sealed number. A test that scans the sealed columns for anything without the `enc:` prefix fails the build if a plain value ever appears. If D8-5 is not ready when 3b is, 3b falls back to order B (staff posted without a bank account, added later by the normal approved change): in neither case does 3b write a plain bank number.

**Built.**
- `src/lib/field-crypto.ts` (D8-1): seal and open (AES-256-GCM, fresh nonce per value, bound to company, table, column and row), the keyed hash (HMAC-SHA-256, tidied value, per-company key, kind mixed in), last four and the mask. 15 unit tests.
- `src/server/services/field-keys.ts` (D8-2): master key from `FIELD_MASTER_KEY_V<n>` (and `FIELD_MASTER_KEY_CURRENT`), a company's data keys made on first use (one active key, concurrent first uses safe), stored wrapped, cached for five minutes, fails closed and says so without naming the key, refuses a destroyed company.
- Migration `20270206090000_field_encryption_foundation` with a `down.sql`: table `OrganizationDataKey` (never deleted, wrapped keys only rewritten to destroy them), and seven nullable columns and two indexes on `Employee` (D8-3). Up, down and up again rehearsed on a scratch copy; tested on the test database only; NOT applied to the development database.
- `src/server/services/employee-sensitive.ts` (D8-3, D8-4): `protectEmployeeNin`, `findEmployeesWithSameValue` (by hash, inside the company, needs `employee.sensitive`), `revealEmployeeNin` (needs `employee.sensitive` and a reason of 15 characters or more; recorded as `SENSITIVE_REVEAL` with who, whose and why, never the number).
- 13 integration tests (`tests/integration/field-keys.test.ts`).

**Not built.** Sealing the existing bank, tax and pension columns; the read side for them (D8-5); a screen or import that writes a number; a destroy action (the database refuses a rewrite except to destroy, and the code refuses a destroyed company, but nothing yet destroys a key: that needs its own approval design); master-key rotation job; back-fill; masking the old audit entries; TOTP secrets.

**D8-5, the read side (founder go 2026-12-10).** A spike first (throwaway, nothing kept) showed a Prisma QUERY extension on every model and operation can open sealed values at the top level, through nested includes, two levels deep and inside transactions. A RESULT extension cannot be used (its compute is synchronous, and opening a value needs the key lookup). Built:
- `src/lib/sealed-read.ts` (pure): which columns can be sealed (Employee and PayrollRecord: account number, tax id, pension PIN; PaymentTransaction: account number), widening a select that asks for a sealed column so the row id and company come back too (a sealed value is bound to them), opening what comes back through any depth of relations, and taking out what it added. A sealed value it cannot place, or cannot open, STOPS the request with an error: sealed text is never passed on as if it were a number, and nothing is shown blank. A value that is not sealed passes through untouched and needs no key. 15 unit tests, including one that fails if a sealed column is renamed away.
- `src/lib/db.ts`: the one database client is the same client with this hook on. The key service is loaded when first needed (it reads its keys through this client).
- 8 integration tests (`tests/integration/sealed-read.test.ts`): real numbers come back from a top-level read, a list, a nested include and a nested select while the database holds only sealed text; a select of the number alone works; old plain numbers are untouched; a missing key, a changed value, a value moved to another company, and a value moved to another employee of the same company all stop the request; a real payroll run on an employee whose details are sealed; the bank file and the payslip are identical from sealed and plain snapshots (and the payslip prints only the last four); 3,000 sealed rows read in under 10 seconds.
- Not done, still to do before 3b writes a bank number: sealing on WRITE (create and update, row id first), searching on a sealed column (the employee search by account number does not work on sealed text), grouped totals and raw SQL on these columns (none found today, to be guarded by the scan test), and back-filling old rows. Until those exist every flow still writes plain numbers and nothing in the database is sealed.

**Sealing on write (founder go 2026-12-10).** Built: `src/lib/sealed-write.ts` (pure) and the same hook in `src/lib/db.ts`. EVERY write of an employee's, a payroll record's or a payment line's account number, tax ID or pension PIN is sealed before it reaches the database, whoever writes it (screens, payroll, payment batches, change-request approval, the seed), so no write path can leave one plain. The row id is made BEFORE sealing (a create without an id is given one). On an employee the keyed hash and the last four are written in the same step (`accountNumberHash`, `accountNumberLast4`, `taxIdHash`, `pensionPinHash`). Clearing a number clears them too.
- It refuses, with an error, rather than write a plain number: a missing or wrong master key, a value that is already sealed (it would be bound to the wrong row), a row it cannot find, and setting a number on many rows at once or inside a nested update (each row needs its own seal: update one at a time). A write that carries no number needs no key.
- Searching: the employee list finds a person by their FULL 10-digit account number (by hash) or the last four digits (by the last four kept beside it); a piece from the middle of a sealed number is no longer searchable. **Assumption for the founder:** that is the search behaviour from now on. The change-request duplicate check now compares hashes (and still the plain number, for rows from before sealing).
- Rows already in the database stay as they are (plain ones still read, and still match a duplicate check) until they are back-filled: a separate step that needs a backup and her go.
- Tests: 17 unit, 12 integration (`tests/integration/sealed-write.test.ts`: created, updated, cleared and approved numbers sealed; same number in two companies sealed and hashed differently; duplicate found by hash and against a plain old row; search; payment batches sealed line by line; a scan that no number of a company is plain in the three tables after every write path; a missing key refuses the write and leaves no row; a source scan that nothing builds its own database client or writes these columns with raw SQL). The read tests now simulate old rows with plain SQL.
- Found on the way: 3,000 values sealed at once all asked for the company's key before the first answer was in and hit the database 3,000 times (84 s). Concurrent requests for the same key now share one lookup.
- **The test seed needs the test master key.** The seed now writes sealed numbers, so it needs a master key: `tests/test-keys.ts` holds the test key (not a secret, synthetic data only) and both the vitest config and the global setup use it, so the seed no longer picks up the development key from `.env`. **CI change:** `.github/workflows/ci.yml` gets a CI-only placeholder `FIELD_MASTER_KEY_V1` (and `_CURRENT`), because the "Smoke test" step seeds the primary database outside vitest. Deploying without a master key makes every write that carries a number fail by design.
- **Still plain, to do next (slice 2):** the old and proposed values inside change requests (`EmployeeChangeRequest.previous` and `.proposed`), and anything bulk onboarding stages before posting. Until those are sealed, "bank numbers are never stored in plain text" is NOT yet true for those two places. Also not covered by the founder's rule today: vendor and company bank accounts (`Vendor`, `BankAccount`), which hold the company's own accounts; flagged for her decision.
- Later: back-fill of old rows (backup first, her go), and a destroy action.

## 6. Questions for the founder (answered in section 7)

1. **Where does the master key live for now?** Recommended: an environment variable on whichever server runs it, behind the `KeyProvider` interface, moving to a cloud key service when a host is chosen. This is decision 1 of `field-encryption-plan.md` and it is still open.
2. Bind the ciphertext to the company and column only (recommended) or also to the row?
3. Order A or B for the bank number in 3b?
4. Is D8-1 to D8-4 (library, keys, hash columns, masking) the slice you want first, with the existing columns left for D8-5?
