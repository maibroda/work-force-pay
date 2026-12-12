# Explain-back note: break-glass support access, piece P3 (one migration, NOT applied to the development database)

Design: `docs/plans/payroll-controls-p3-break-glass-design.md`. Decisions: founder, 2026-12-11 and 2026-12-12.

**What the code does, step by step**

1. A **platform administrator** (and nobody else) can *ask* to look at one company's records: which company, which of six named areas, how many hours (1 to 24, four by default) and a written reason of at least 20 characters. The company's Company Administrators are emailed, and the request is written in the company's own audit log. **Nothing opens yet.**
2. That company's **Company Administrator** (and nobody else, not even the platform administrator) says yes or no. A Company Administrator who is the company's only payroll person may. A company with no active Company Administrator cannot be asked at all. On yes, the window starts now and lasts the hours asked for.
3. The support person presses *Go in*. Two-step sign-in must be on. The entry is recorded, and the company is emailed the first time. From then on every request is checked against the grant **in the database**: when the window ends, or the administrator revokes it, the next click is refused.
4. Inside, the person is **not** the platform administrator. Their role name is one that holds nothing, so every old direct check (hand over the owner, the price book, the subscription switch) fails. The central permission check allows only the *view* rights of the granted areas. Nothing that writes, reviews, approves, locks, pays, reconciles, reveals a whole identifier number, exports or downloads is in any area. API routes are closed to a support session altogether, and an action that asks for no permission is refused.
5. Every page and action is added to an **append-only access record** (the path only, never a value) which the database refuses to change or delete. The company's administrator reads it on the *Support access* screen. A refusal after the grant ended is recorded too.

**Where each rule comes from.** Your decisions D1 and D2 (2026-12-11), the answer on the sole payroll person and Q1 to Q6 (2026-12-12). The 24-hour cap, the minimum reason and the "authoriser is not the requester" rule are held by the database as well as the application.

**What could go wrong.** (a) A mistake in the central permission check would be an access-control mistake: it is proved by a test that walks every permission in the application. (b) A company whose Company Administrator is unavailable cannot let support in (deliberate, no override). (c) Statutory settings cannot be read in a support session: the application has no read-only settings right, so the "settings" area is the company structure and clients. (d) The migration is **not applied** to any development or production database; it has been run only on private test databases.

**Worked example.** Ada from support asks for PAYROLL for 4 hours: "Total does not match what the owner sees". Bola, the company's Company Administrator and only payroll person, agrees at 09:00. Ada goes in at 09:05 and opens the runs page (recorded). She presses Approve: refused, and recorded. At 13:00 her next click is refused. Bola sees every page she opened.

**Which tests prove it.** `tests/unit/support-access.test.ts` (areas hold only view rights; every permission in the application is checked; the window) and `tests/integration/support-access.test.ts` (asking, authorising, the sole payroll person, database checks, revoking, entering, two-step sign-in, read-only in a live session, the record cannot be changed, isolation between companies).
