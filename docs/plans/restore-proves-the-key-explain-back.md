# Explain-back: the restore check and checklist prove the encryption key

1. Each company has its own key pair, stored locked. Only the server's master key (`FIELD_MASTER_KEY_V<n>`) unlocks it, and the master key is never in the database or a backup.
2. `npm run db:restore-check` restores the backup into a scratch database, then tries to unlock every company key in that copy.
3. It then opens one sealed value for each company in each sealed column (account number, tax ID, pension PIN, national ID), and throws the number away.
4. If anything does not open, the restore check says how many opened and ends as FAILED. It skips the ledger check, which reads the same sealed values and could only fail less clearly.
5. Keys marked destroyed are left shut and counted. A backup with nothing sealed says the key was not tested, and passes.
6. The Launch Checklist does step 2 on the live company keys of the bureau and all its clients. It does not open any number.
7. The app now unlocks company keys through the same few lines the check uses, so the two cannot disagree.
8. **Worked example.** A backup holds keys for 4 companies. One character of the offline copy was copied wrongly. Before: the restore check passed. Now: "0 of 4 company key(s) opened", FAILED.
9. What could go wrong: run on the server without setting the offline copy, it proves only the server's key. It samples numbers, it does not open every one. It cannot tell that a second copy exists.
10. Proved by `tests/unit/data-key-check.test.ts`, `tests/integration/restore-key-check.test.ts` and the new case in `tests/integration/launch-readiness.test.ts`.
