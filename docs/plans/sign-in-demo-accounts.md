# Plan: demo accounts on the sign-in page

Date: 2026-12-22. Status: **built on branch `sign-in-demo-accounts-plan`, not merged.** The founder approved both changes ("Build both changes", 2026-12-22).

## 1. What was found

Checked on `main` at `af39307`.

1. `src/app/(auth)/login/page.tsx` shows eight demo email addresses and their shared password to every visitor. There is no condition.
2. `src/app/(auth)/login/login-form.tsx` also fills in `admin@demosecurity.test` in the email box for everyone.
3. The same password is in `prisma/seed.ts`, `README.md`, the browser test and several tests. **The GitHub repository is public**, so the password is published whatever the sign-in page shows.
4. The seed also gives that password to six ThreeRoots Payroll Services logins, including `founder@threeroots.test` (Company Admin). They are not listed on the page, but they are in the public seed file.
5. None of the seeded accounts has a second factor set up by the seed. The lockout after failed attempts does not help when the first guess is right.
6. A search of `src/`, `public/` and `docs/manual/` for the password and the demo addresses found them only on the sign-in page. API responses were not examined one by one.

What already protects a real installation: the seed refuses to run in production or against a database on another machine, unless someone types that database's name to confirm (`src/lib/seed-guard.ts`). An installation that was never seeded has none of these accounts.

### Existing hosted databases

No hosted database was checked for the seeded accounts. Whoever runs one should look for them.

## 2. Severity

| Case | Severity | Why |
| --- | --- | --- |
| The sign-in page as written | Medium | It advertises a known password and invites attempts. It grants nothing where the seed was never run. |
| A database reachable from the internet that was seeded and not changed afterwards | High | Anyone who reads the public repository can sign in as a company administrator, ThreeRoots included. |

Hiding the list fixes the first case only. The second needs change C below.

## 3. Proposed changes

**A. Show the list only when switched on.** A new setting `DEMO_SIGN_IN`, off unless it is exactly `on`, controls both the list and the pre-filled email. This follows the `HELP_CENTRE` switch and the rule that switches default to off. No database change.

Other options:
- Delete the list altogether and keep it only in the README. Smallest and cannot be set wrongly, but the local demo loses its cheat sheet.
- Show it whenever the app is not running in production. Not recommended: a locally built demo counts as production, and the rule is hidden rather than chosen.

A database check ("is there a demo company?") is not proposed: a seeded hosted test database would answer yes and show the list to the internet.

**B. Keep the README as it is.** It documents local use.

**C. A hosted database may not be seeded with the published password.** When the seed is pointed at a database on another machine (only possible after typing its name), it also requires `SEED_DEMO_PASSWORD`, at least 12 characters and not the published one, and uses that for every seeded login. Local seeding is unchanged when the setting is empty. One addition made while building: if `SEED_DEMO_PASSWORD` is set for a local database it is used, under the same rules, rather than silently ignored.

C does nothing for a database seeded before it. Those passwords must be changed, or the accounts disabled, by the founder.

## 4. Tests to write first

1. The switch is off when unset, empty or any value other than `on`.
2. With the switch off, the sign-in page contains no demo address and no password, and the email box is empty.
3. With the switch on, both appear.
4. Seed password: local database gets the published one; a confirmed hosted database without `SEED_DEMO_PASSWORD`, with a short one, or with the published one, is refused before any table is emptied; with a good one it is used. The password is never printed.

## 5. What could break

- **Browser test** (`e2e/smoke.spec.ts`): types both email and password, so removing the pre-fill should not affect it. To be confirmed by running it.
- **Smoke script** (`scripts/smoke.ts`): signs in by cookie, not through the form.
- **Manual screenshots:** the sign-in picture is cropped to the form. Done after this change: taken again with the crop moved down, because the form sits lower without the demo list.
- **Your local demo:** add `DEMO_SIGN_IN="on"` to `.env` to keep seeing the list.
- **The seed's closing message** prints the published password; it must not print a chosen one.

## 6. Questions for the founder

1. How should the list be shown? **Recommended: the switch, off by default** (change A). Otherwise: delete it.
2. Should seeding a hosted database require its own password (change C)? **Recommended: yes.**
3. Does any hosted database contain the demo or ThreeRoots logins with the published password? If you are not sure, change those passwords or disable the accounts now. This does not wait for the build.
