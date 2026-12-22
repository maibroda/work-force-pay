# Explain-back: who sees the demo accounts, and which password the demo data gets

1. When somebody opens the sign-in page, the server reads one setting, `DEMO_SIGN_IN`.
2. Only the word `on` shows the list of demo accounts and fills in the admin address. Unset, `true`, `1` or a typo show a plain sign-in form.
3. The rule comes from CLAUDE.md rule 8 (switches start off) and follows the Help Centre switch.
4. The demo data loader first decides whether it may empty the database at all (unchanged rule: this machine and not production, or the database's name typed).
5. It then chooses the password. A database on this machine gets the published demo password. One elsewhere, or in production, is refused unless `SEED_DEMO_PASSWORD` has 12 characters or more and is not the published one.
6. Both checks happen before anything is deleted.
7. Worked example: seeding `hosted` on another server with `SEED_CONFIRM_RESET=hosted` and no `SEED_DEMO_PASSWORD` stops with nothing touched. With `SEED_DEMO_PASSWORD` of 12 characters, every seeded login, the six ThreeRoots ones included, gets that password.
8. What could go wrong: a hosted database reached through a port on this machine looks local and would get the published password. A database seeded before this change keeps it. A chosen but weak 12-character password is accepted.
9. Tests that prove it: `tests/unit/demo-sign-in.test.ts` and the `seedPassword` and seed-script cases in `tests/unit/seed-guard.test.ts`.
