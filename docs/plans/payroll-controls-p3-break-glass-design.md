# P3 design: break-glass support access (read-only, time-limited, audited)

Piece P3 of `docs/plans/payroll-controls-phase2-plan.md`. **A design only: no schema file, no migration, no code.** Decisions already taken (founder, 2026-12-11 and 2026-12-12) are quoted as rules; the rest is proposed and marked as a question.

## The rules already decided

1. Read-only. Never review, approve, pay or reconcile a payroll, and it never counts as an independent check.
2. Company-specific: one grant, one company.
3. Named data areas and an explicit written reason.
4. Default 4 hours, maximum 24.
5. Authorised by the company's Company Administrator. A Company Administrator who is the only payroll person **may** authorise it for their own company (answered 2026-12-12).
6. The requester, the authoriser, the scope, the start and end times and **every access** are logged.
7. Platform administrators are not payroll users and are not counted as one (done in #344 and #349).

## What exists today (checked in the code)

- A platform administrator belongs to **one** organization. `mayWorkIn` (`src/lib/auth/bureau-access.ts`) lets someone work in another company only if that company is a **client of their own organization** and, for bureau staff, a `StaffClientAccess` row exists. So there is **no route at all** into an arbitrary company. Break-glass is a **new route**, not a tweak.
- `getSession` re-checks that access on every request, so removing it takes effect at once. The break-glass grant uses the same moment: it is looked up on every request and expiry ends the session on the next click.
- Server-side checks go through `canCtx(ctx, permission)` (`src/lib/hr-functions.ts`), which already has a second route for delegated HR officers' grants. A break-glass session needs the opposite: **only** the granted read rights count, whatever the user's own role holds.
- The audit log records `ctx.homeOrgId` as "bureau" in its metadata. A break-glass entry needs its own clear marker.

## Design

### 1. Two new tables (one migration, reversible, rehearsed on a copy)

**`SupportAccessGrant`** (one row per request, changed as it moves on)

| Column | Meaning |
|---|---|
| `id`, `organizationId` | the company the grant is for (the company's own id) |
| `supportUserId` | the platform person who asked |
| `reason` | written reason, at least 20 characters |
| `areas` | list of named data areas (see below), at least one |
| `requestedHours` | 1 to 24, default 4 |
| `status` | `REQUESTED`, `ACTIVE`, `DECLINED`, `REVOKED`, `ENDED_EARLY` (expiry is read from the times, never stored) |
| `requestedAt` | when asked |
| `authorisedByUserId`, `authorisedAt`, `startsAt`, `endsAt` | who said yes, when, and the window. `endsAt` is `startsAt` plus the hours, never more than 24 |
| `closedByUserId`, `closedAt`, `closeReason` | declined, revoked or ended early |

Database checks (not only application checks): hours 1 to 24; `endsAt - startsAt` at most 24 hours; the authoriser is not the support user; the reason is at least 20 characters; at least one area; an `ACTIVE` row has an authoriser and a window.

**`SupportAccessEvent`** (append-only, with the same trigger the run status history uses, so a row can be added but never changed or removed, whoever is connected)

`id`, `grantId`, `organizationId`, `userId`, `at`, `kind` (`ENTERED`, `PAGE`, `API`, `REFUSED_WRITE`, `REFUSED_EXPIRED`), `path`, `method`. **No data values**: only where the person looked, never what they saw.

Grant lifecycle (request, authorise, decline, revoke, end early) also goes to the normal audit log through `logAudit`.

### 2. The route in

- `mayWorkIn` gets one more way to say yes: an `ACTIVE` grant for this user and this company whose window contains now. Nothing else about bureau access changes.
- The session in that company is marked as a support session (`ctx.supportGrant = { id, areas, endsAt }`).
- Each request re-reads the grant. Expired or closed means the session is refused on that request, and a `REFUSED_EXPIRED` event is written.
- The support user must have two-step sign-in set up (the same check the report downloads use).

### 3. Read-only is enforced where permissions are enforced

- `canCtx` gets a first line: if the context is a support session, the answer is yes **only** when the permission is in the fixed read set of the granted areas. The user's own role is **not** consulted, so the platform administrator's other rights do not leak in.
- The read sets contain `*.view` rights only. A test proves that **no write, review, approve, lock, pay, reconcile, reveal-identifier, export or settings-change right is in any area**, by listing every permission in the application and checking each one is either in no area or ends in a read verb.
- Writes already call `assertCan` first, so they are refused by the existing check, and the refusal is logged as `REFUSED_WRITE`.

### 4. Named areas (proposed; question Q1)

| Area | What it lets support read |
|---|---|
| `EMPLOYEES` | employee records, with bank, tax, pension and NIN numbers masked as they are for everyone |
| `PAYROLL` | payroll runs, payslips (masked), the register, validation issues, the payment state |
| `ATTENDANCE_INPUTS` | attendance, overtime and other payroll inputs |
| `LEAVE` | leave requests and balances |
| `SETTINGS` | statutory and company settings, read only |
| `AUDIT` | the company's audit log |

Never in any area: revealing an identifier number (the D8 reveal right), downloading reports or payment files, the owner's controls report, anything that writes.

### 5. Screens (small)

- Platform administrator: a request form (company, areas, hours, reason) and "my grants".
- Company Administrator: a list of requests with Authorise, Decline, and Revoke on an active grant; a visible banner while support is inside.
- Both: the access events of a grant, so the company can see exactly where support looked.
- Not built here: any change to how bureau staff reach their clients.

### 6. Tests (written first, before any code)

1. Without a grant a platform administrator cannot enter a company that is not their own.
2. A request does nothing until a Company Administrator of **that** company authorises; another company's administrator cannot, and the support user cannot authorise their own request.
3. A sole-payroll-person Company Administrator can authorise (the 2026-12-12 answer).
4. Default 4 hours, 24 maximum: 25 is refused by the database as well as by the application.
5. During the window the person can read the granted areas and **cannot** read an area not granted.
6. During the window every write, review, approve, lock, pay, reconcile, reveal and export is refused, for every permission in the application (the list test above).
7. At `endsAt` the next request is refused; revoking refuses the next request at once.
8. Every entry and every request is in `SupportAccessEvent`, with no data values; the table cannot be updated or deleted.
9. A grant for company A gives nothing in company B.
10. A support session never counts as a payroll person, a reviewer or an approver (the counting rule, the review and approval checks).
11. Isolation: another company cannot see this company's grants or events.
12. The migration goes up, down and up again with identical row counts.

## Decisions recorded (founder, 2026-12-12: "use your recommendations")

- **Q1.** The six areas stand as proposed: employees (identifiers masked), payroll, attendance and inputs, leave, settings, audit log. Never: identifier reveal, downloads and payment files, the owner's controls report, anything that writes.
- **Q2.** Only the Platform Administrator role may request. No separate support login.
- **Q3.** An email to the company's Company Administrator when support asks, and another the first time support enters.
- **Q4.** A company with no active Company Administrator cannot let support in. No override.
- **Q5.** Every page and API request is logged, path only, no data values.
- **Q6.** The company can see its ended grants and their access events for the retention period of the audit log.
- **Sole payroll person (2026-12-12):** a Company Administrator who is the only payroll person may authorise a grant for their own company.

**Status: the design is approved. No migration has been authorised.** The two tables, the code and the tests wait for a separate explicit "go" for the migration.

## Questions that were put to the founder (answered above)

- **Q1. The six areas above: right?** Anything to add, remove or split (for example, payslips apart from the payroll register)?
- **Q2. Who may request?** Proposed: the Platform Administrator role only (our technical support function). The old project notes say "our support staff (no default access to salary data)": is there a separate support login you want, or is the Platform Administrator it?
- **Q3. Tell the company?** Proposed: an email to the Company Administrator when support asks, and another the first time support enters. Fine?
- **Q4. A company with no active Company Administrator** cannot authorise anyone, so support cannot be let in. Proposed: that is correct and stays so (no override). Agree?
- **Q5. Log every page and API request, or only the first entry plus each different area?** Proposed: every request, path only (it is cheap and it is the strongest record).
- **Q6. Can the company see grants after they have ended?** Proposed: yes, for the retention period of the audit log, so an administrator can always see who was inside and when.

## What I need before building

A separate, explicit **go for the migration** (two new tables, a reversible `down.sql`, rehearsed on a copy of the seeded database first), plus answers to Q1 to Q6 (or "use your recommendations"). Nothing is built, and nothing touches any database, until then.

## Risks

- A mistake in `canCtx` would be an access-control mistake, so it gets the list test above and the review of the independent reviewer (critical file).
- Every request writes one row while a support session is open. That is rare and short, so the cost is small; the table is indexed by grant and time.
- Hosted Supabase `workforcepay` (treat as real data): not touched, as always.
