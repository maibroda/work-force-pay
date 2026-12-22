# Plan: how ThreeRoots' own company gets marked as a production company

Written 2026-12-22. **Documentation only. Nothing here is built, no identity is created, and no migration is needed.** It answers question 2 of `docs/plans/bureau-own-company-gate.md` (merged as #419, built as #423): the gate on the bureau's own company applies only while a platform administrator has marked the company as production, and today nobody can set that mark for ThreeRoots. Requirement: CLAUDE.md rule 3 (payroll for production clients is blocked while a required statutory setting is unverified), rule 5 (access control, audit, MFA for administrator roles), rule 9 (scope).

## 1. What exists now (checked in the code on main, 2026-12-22)

1. **The mark.** `setProductionFlag` (`src/server/services/policy-activation.ts`) sets `Organization.isProduction` for **the company the caller is signed in to**, with a written reason, and writes the audit entry `PRODUCTION_FLAG_CHANGED`. It needs the permission `policy.production.set`.
2. **Who holds the permission.** Only the **SUPER_ADMIN** role. It is deliberately kept away from the company administrator ("the founder only", `permissions.ts`).
3. **Where a SUPER_ADMIN exists.** The seed creates one, `superadmin@workforcepay.test`, in the demo company. The seeded ThreeRoots founder is a COMPANY_ADMIN, so they cannot mark their own company.
4. **No path in the app creates one.** The add-a-user screen offers no SUPER_ADMIN (`users.ts`). A SUPER_ADMIN exists only if the seed or the database puts one there.
5. **What a SUPER_ADMIN is.** The app treats it as a platform sign-in, "not one of the company's people": it cannot run payroll (`PLATFORM_ADMIN_NO_PAYROLL`), does not count towards the small-company check, and holds no payroll-control right.
6. **Two-factor.** The bureau's rule covers everyone who works for the bureau from the bureau's start day (`staffTwoFactorFrom`), including a SUPER_ADMIN signed in to a bureau company. Where the bureau has not set that day, a role is covered only if its company policy lists the role.
7. **What the mark does.** For the bureau's own company it switches the payroll gate on (#423). It also puts that company's hourly-pay and holiday-recovery switches behind the activation gate (a second person must approve turning them on).

**Consequence:** the gate on the bureau's own payroll is built, tested and merged, and it applies to nobody, because the mark cannot be set.

## 2. Options

| | What | For | Against |
|---|---|---|---|
| **A (recommended)** | Create **one SUPER_ADMIN identity inside ThreeRoots** by a controlled, audited script (no change to the app's screens or permissions). It marks the company, and is then switched off. | Smallest step. Keeps the "founder only" design. Nothing in the permission model changes. | A new identity with the platform's widest rights, so it needs strong safeguards (section 4). |
| B | Let ThreeRoots' company administrator mark their own company. | No new identity. | The bureau could turn its own payroll gate off. It changes the permission design and needs its own plan, tests and your go. |
| C | Set `isProduction` by seed or migration at go-live. | Quick. | No named person, no reason, no audit entry. The audit trail is the point of the mark. **Not recommended.** |

## 3. The plan (option A)

**What I would build.** A command-line tool in `scripts/` (not part of the web app) that creates the platform administrator inside one named bureau company, and a second mode that switches it off or on again. Nothing else changes.

1. **Tests first** (it touches access control and the audit log, so CLAUDE.md rule 4 applies): the tool
   - refuses a company that is not a bureau (a SUPER_ADMIN can exist only in a bureau company, never in a client company or a stand-alone company);
   - refuses if that company already has an active SUPER_ADMIN, or if the email is already in use anywhere;
   - creates the user with role SUPER_ADMIN, active, **with two-factor enrolment required before the first use** (it cannot be used to sign in until the second factor is set);
   - writes an audit entry (action, company, **the names of the fields, no email or password**, the operator's name and the reason);
   - never prints, logs or stores a password in clear: first sign-in uses a one-time set-up route that the existing sign-in flow already supports (to be confirmed at build time, see question 5);
   - in switch-off mode sets `active=false` and records it; in switch-on mode needs a reason and records it;
   - is tenant-safe: its effect on the named company leaves every other company untouched (a cross-company isolation test).
2. **Then the tool**, with a `--dry-run` that prints what it would do and changes nothing, and which only runs when the operator types the company code twice.
3. **Docs:** a short operating procedure `docs/ops/platform-administrator.md`, an entry in release notes, the data dictionary line if a column is touched (none expected), and an explain-back note.
4. **No new permission, no new screen, no migration.** The existing `setProductionFlag` page (`/compliance/activation`) is used as it is.

**Order of operations at go-live (your decision on timing):**
1. HR and Finance sign ThreeRoots' own four rules (PAYE, pension, employer contributions, minimum wage) in its own library, as they do for clients (#423 note: if they have not, the gate stops ThreeRoots' own payroll the moment it is marked).
2. You approve this plan's go for the tool. I build and test it.
3. You run the tool for ThreeRoots (or I run it with you watching).
4. You sign in as the new identity, enrol two-factor, and mark the company as production with a written reason.
5. The identity is switched off. It is switched on only to take the mark off, with a reason, and switched off again.

## 4. Safeguards for the new identity

- One per bureau company, only inside a bureau, never inside a client.
- **Switched off between uses**, so a stolen password or a leaver cannot use it.
- Two-factor before first use; the bureau's staff two-factor day set so it is covered.
- Every create, switch-on, switch-off and mark change is in the append-only audit log, with the operator's name and a reason; the log holds field names, not the email or password.
- It cannot run payroll, approve, export or see salary data (those rights are already withheld from SUPER_ADMIN), so it can mark and unmark, nothing else.
- Held by **you personally**, not by staff, and not by me.

## 5. Questions for you (the plan waits for your answers and a "go")

1. **Option A, B or C?** I recommend A.
2. **Who holds the identity and how is it named?** I will not write a real person's name or email into the repository; the tool takes them as arguments when you run it. Is it you personally?
3. **Switched off between uses** (recommended), or always on?
4. **Do you accept the side effect** that marking ThreeRoots production also puts its hourly-pay and holiday-recovery switches behind the activation gate (a second person must approve turning them on)?
5. **First sign-in route.** I must confirm at build time how a brand-new user first sets a password in this app (a reset link or a temporary password). If neither is safe enough, the tool will stop and I will come back to you before building anything.
6. **Timing.** Should this wait until HR and Finance have signed ThreeRoots' own four rules, so the gate does not stop ThreeRoots' own payroll on day one? (Recommended: yes.)

## 6. Risks and what I will not do

- A platform administrator inside ThreeRoots is a real new door. The safeguards above make it a narrow one, but it is yours to accept.
- I will not create the identity, mark any company, or touch any production database before your "go". The tool will be tested only on private test databases with synthetic data.
- Not included: option B's permission change, a platform-owned rule library for companies that are not bureau clients (a separate, later plan), and any change to who may run payroll.
- Not run: nothing has been built, so there is nothing to test yet.
