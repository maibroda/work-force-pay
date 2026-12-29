# The database reset safety check

Written and built 2026-12-29. Section 1 describes how it was before the fix.

## 1. The two gaps

| # | Gap | Severity |
|---|---|---|
| 1 | `npm run db:reset` runs `prisma migrate reset --force`. It drops every table on whatever `DATABASE_URL` points to, with **no check and no question**. The seed's safety check runs only afterwards, when the data is already gone | High |
| 2 | For a database not on this machine, the seed's check asks only for the database's **name**. Hosted databases are often all called `postgres`, so a confirmation meant for one erases another | Medium to high |

Both need the address of a real database to be in the settings on the computer running the command. No command has been run to try either one against anything.

## 2. What would change

**Gap 2.** On this machine nothing changes. Elsewhere, the confirmation becomes `user@host/database`:

```
SEED_CONFIRM_RESET=USER@pooler.example.invalid/postgres
```

Example: two projects share a host and both databases are called `postgres`; their users are `postgres.alpha` and `postgres.beta`. A confirmation typed for alpha is refused for beta. The refusal says what to type but leaves `USER` for the person to fill in, so the user name is never printed (an existing test requires that).

Two smaller points in the same reading of the address: it must use the same user and host the connection uses (`?user=` overrides the user; a repeated `?host=` takes the last one).

**Gap 1.** `db:reset` runs a new small script, `scripts/db-reset.ts`, which checks the target and the demo password **before** starting Prisma's reset. If either check fails, nothing is touched.

## 3. Files

| File | Change |
|---|---|
| `src/lib/db-target.ts` (new) | One reading of a database address. `targetOf` moves here from `backfill-guard.ts`, so the two checks cannot disagree |
| `src/lib/backfill-guard.ts` | Uses it. It has the same repeated-`?host=` point today |
| `src/lib/seed-guard.ts` | Uses it |
| `scripts/db-reset.ts` (new) | The checks, then the reset |
| `package.json` | `db:reset` runs the script |
| `.env.example`, `README.md`, release notes, `.github/CODEOWNERS` | Say the new form |

No migration, no new package, nothing touching pay or existing data.

## 4. Tests

`tests/unit/seed-guard-remote.test.ts`: 11 tests, all failing before the build and passing after it. None can reset a real database: where Prisma is started at all, it is pointed at a port of this machine where nothing listens.

A real reset of a database has **not** been run: Prisma blocks a forced reset started by an AI tool without explicit consent, and that was left alone.

**Existing tests that changed, with the founder's yes.** They confirm a database elsewhere by its name alone, which is the rule being replaced. Only the typed value changes; no assertion about refusing is dropped.

| Test in `seed-guard.test.ts` | Change |
|---|---|
| "allows a refused target only when the confirmation is exactly the database's name" | Elsewhere: the full form. Local production: still the name. Its title now ends "exactly what is asked for" |
| "tells the person how to confirm, naming the database" | Expects the full form |
| The three `seedPassword` tests that use a confirmed database, and the one seed-script test that does | Their test value becomes the full form |

## 5. What it does not stop

- Typing `npx prisma migrate reset --force` yourself, or running SQL directly.
- A remote database reached through a tunnel on `localhost`: it looks local.
- `npm run db:setup` applies migrations **before** the seed check is reached. It erases nothing, but it does change a remote database. Not part of this plan.

The surest protection stays not keeping a real database's address in the settings file on a working computer.

## 6. Choice confirmed

The founder took the recommendation on 2026-12-29: a database elsewhere can still be reset with a typed confirmation, the same rule as the seed, rather than always being refused.
