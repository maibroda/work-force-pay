# Multiple roles per user, and what a "super user" means (plan, nothing built)

Written 2026-12-14. Phase C of `docs/plans/platform-redesign-audit-2026-12-14.md`, from your messages of 2026-12-13 ("pick more than one role for a user", "add or remove roles", "a super user to be able to do all") and your answer on 2026-12-14 ("go with your recommendations"). Plan only: no code, no migration. This is a change to **access control**, a critical module, so it needs your "go" on this plan and a second "go" for its migration.

## 1. Decisions taken from your answers

1. **Super user = sees and administers everything, but keeps the separate-person rule.** Nothing a super user does is "automatically approved". Payroll, payment and reconciliation steps keep their rule that one person cannot do two steps on the same payroll (with the existing one-person-company exception). This follows your decisions D1, D5 and the whole of P1 to P6, which the earlier sentence "automatically approved" would have undone.
2. **No new "super user" role is needed.** Today the **Company Administrator** already holds every right except changing its own subscription, the welfare right and a few controls kept apart on purpose; the **Platform Administrator** (`SUPER_ADMIN`) is the platform's own staff and, by D1, holds no payroll transaction right. With several roles per user, a company can give one person the combination it wants. If you want a named "super user" that is exactly the Company Administrator, say so and I will only rename the label.

## 2. What exists (measured)

- A user has **one** role (`User.role`, an enum). It is copied into the session and into every request's context (`ctx.role`).
- Permissions come from a table keyed by role (`ROLE_PERMISSIONS`). The check `can(role, permission)` is called with the role in **471 places in 250 files**; `canCtx(ctx, permission)` (47 places) is the same check taking the whole context. `ctx.role` is read in 251 files. Another **87 lines in 48 files compare a role directly** (for example "supervisor sees only their beats", the client portal redirect, the bureau slot for HR or Finance).
- **Who counts for payroll separation is counted by role**: `payrollControlStaff` lists active users whose role holds a payroll-control right, to decide if a company is "small", whether someone is the only payroll user, and who may review. A person with two roles must still count **once**.
- **The separation rules themselves are per person** (user id): preparer, submitter, reviewer, approver, releaser, certifier. So a person holding two roles is still one person for every rule. This is the property that keeps the controls safe.
- Session version and the audit log already exist (a role change can end a person's sessions and be recorded). Two-factor is required for some roles.

## 3. Proposed design

1. **Data.** Keep `User.role` as the person's **primary role**, unchanged. Add a table `UserRole` (user, role, who granted it, when, why, optional end date). A person's **effective roles** are the primary role plus the active rows. Additive migration, reversible, no existing row touched, no back-fill: a user with no extra rows behaves exactly as today.
2. **Permissions.** A person holds the **union** of the permissions of their effective roles. `canCtx` and the session context carry the list of roles; `can(role, ...)` stays for a single role.
3. **Combinations that are never allowed** (checked on the server when a role is added): the Platform Administrator role cannot be combined with any company role (D1); the client-portal roles and the Employee-only role cannot be mixed with internal roles; a role cannot be added twice. Everything else may be combined, but **adding a role that gives a payroll-control right is flagged** in the owner's controls report ("holds roles that together cover run, review, approve, lock and pay"). That is a visibility control, not a way around separation: the per-person rules still stop the same person doing two steps of one payroll.
4. **Editing roles** (add and remove): a new right `users.roles.manage` held by the Company Administrator. Rules: a reason is required; **nobody can change their own roles**; adding a role that carries payroll-control rights needs **a second person's approval** in the same two-person way as other sensitive changes (recommended, see Q2); every change is audited (who, whom, which role, why); the person's sessions are refreshed so the change takes effect at once; removing the last role a person has is refused (deactivate the user instead).
5. **Counting people for payroll.** `payrollControlStaff` and its siblings count a person once if **any** effective role holds a payroll-control right. Tests prove one person with two payroll roles counts as one, never as two eligible people.
6. **Screens.** The user list shows all roles; the user form allows several roles (tick boxes, with the reason and approval step above).
7. **Changing the 471 call sites.** Done in a separate, mechanical, test-guarded step: `can(ctx.role, X)` becomes `canCtx(ctx, X)`. The 87 direct role comparisons are reviewed **one by one** (each answers "does this person hold role R among their roles?", and each gets a test). A guard test then fails if new code calls `can(ctx.role, ...)`.

## 4. Phasing (each its own PR and its own go)

| Step | What | Migration |
|---|---|---|
| C1 | `UserRole` table, effective roles in the session, union permissions in `canCtx`, role editing (service, audit, two-person approval), user screens, owner-report flag | yes, one additive table |
| C2 | Mechanical change of the 471 `can(ctx.role, ...)` calls to `canCtx`, guard test | none |
| C3 | Review of the 87 direct role comparisons; payroll-staff counting by effective roles | none |

C1 alone is safe to ship: until C2 and C3 are done, **extra roles would not yet work in all of the product**, so C1 ships with the "add a role" screen switched off by a setting that defaults to off, and is turned on only once C3 is merged.

## 5. Tests first

Unit: effective roles from primary plus extras, union of permissions, forbidden combinations, an end-dated role stops counting. Integration: a person with PAYROLL_ADMIN plus FINANCE cannot prepare and approve the same payroll, cannot review their own and cannot certify what they released (the P1 to P6 rules, repeated for two-role people); counts as one eligible person; nobody can grant or remove their own roles; the second person's approval is required for payroll-control roles; a role change ends the person's sessions and is audited with the reason; tenant isolation; the Platform Administrator cannot gain a company role; mutation checks (each rule switched off once and a test fails) as for P4 to P6.

## 6. Explain-back (draft)

A person can now hold several roles, and what they may do is everything any of their roles allows. The separation rules do not look at roles but at the person: the same person cannot prepare, approve, release and certify one payroll, however many roles they hold. When someone is given an extra role that carries payroll rights, a second person must agree, a reason is written down, and the owner's report shows that this person now covers several steps. *Worked example:* Ade is a Payroll Administrator (primary) and is also given Finance. Ade can prepare July's payroll and could approve August's, but not approve July's payroll that Ade prepared. The company still has, for counting purposes, one eligible payroll person here, not two.

## 7. Questions for you

- **Q1.** Is "super user" = the Company Administrator (my recommendation: no new role)?
- **Q2.** Should giving a payroll-control role need a second person's approval (recommended), or only a written reason?
- **Q3.** Should an extra role be allowed to have an **end date** (for example a cover role for one month)? Recommended: yes, optional.
- **Q4.** Any role pairs you want forbidden outright (for example Payroll Administrator with Approver-type Finance in a company of three or more)? My recommendation: none forbidden, because the per-person rules already protect each payroll, but flagged in the owner's report.

## 8. Risks and what I will not do

This is the riskiest change in the redesign: a mistake in the union or in one of the 87 direct checks could give someone more access than intended. That is why it is split, each step is test-first with mutation checks, and the add-a-role screen stays off until the review is complete. I will not touch the Platform Administrator's restrictions, the support-access rules, the separation rules themselves, or any permission list except adding `users.roles.manage`.
