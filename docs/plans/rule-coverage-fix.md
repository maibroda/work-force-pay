# Rule coverage fix: rules that start too late or leave a gap (Phase A, part 2)

Founder approval, 2026-12-14: "Implement an automatic rule coverage validation and correction workflow ... identify the exact dates affected, explain the problem in plain language and provide a direct action to correct the configuration. Allow authorised administrators to create or amend effective-dated rules. Do not silently apply future rules to earlier periods or modify historical approved payroll." Self-service, audited, permissioned. Requirement IDs: statutory settings are data (rule 3), audit, access control. No migration.

## 1. What I found
A new rule version could only be added AFTER the latest one (the open version is end-dated the day before). A company whose only version started after its first payroll, or whose versions left a gap, could not fix it from any screen.

## 2. What it does
1. **Exact dates.** For each of the four rule books the Payroll setup card and the refusal now say which days no version covers: from the day after the previous version ended (never earlier than the first period that can still be run) to the day before the next one starts. Example: "Payroll rule: no version covers 01 Jul 2087 to 30 Nov 2087; the next one starts on 01 Dec 2087."
2. **Direct action.** The Open link goes to the rule screen with the start and end date filled in, and the values taken from the version nearest the gap (the one that ended just before it, else the one starting just after it), shown for the administrator to check and change.
3. **A bounded version.** The four creators (PAYE, pension, payroll, employer cost) accept an optional end date. With it the new version is a FILL: it must fit entirely in uncovered dates. Without it nothing changes from before.
4. **Safeguards (enforced on the server, by one pure function, `fillProblem`).** The end is not before the start; it overlaps no existing version, by even one day (PAYE: no active version); it reaches no period whose payroll is APPROVED, LOCKED, PAID or CLOSED (the message says the earliest date it may start). Every existing version is left exactly as it was: no version is end-dated, edited or moved.
5. **Same permission and audit.** `settings.manage`, bureau-managed PAYE and pension rules stay bureau-managed, the same audit actions as before; a fill is marked `gapFill` in the audit entry.

## 3. Decisions
- **"Amend".** I read "create or amend effective-dated rules" as: add a version in the gap, with values the administrator reviews. I did NOT build editing an existing version in place: that would change history, which the same message forbids. Correcting a wrong version stays "add a new one".
- **"Do not silently apply future rules to earlier periods".** Copying a later version's values to earlier dates is possible only because the administrator sees the dates and the values and saves them; it is a new, audited version, never automatic. For PAYE and pension the new version is unverified like any new version, so a bureau client's payroll is still blocked until it is verified.
- **Floor.** The card judges the first period that can still be run, so a gap before an approved or locked period is not offered for fixing.
- **Not built.** No bulk "fix all four at once" button (each book has its own values to review). The first PAYE rule for a company with none is the next piece (guided setup).

## 4. Findings
- Main now has two migrations with the same timestamp prefix 20270217090000 (`minimum_wage_rule` from #364 and `prepayment_reconciliation` from #363). The names differ, so they do not collide, but `minimum_wage_rule` sorts BEFORE `prepayment_reconciliation`, and P6 is already applied to the dev database; Prisma's `migrate dev` may complain about the order, `migrate deploy` applies it. Not touched here.
- The pension form still offers 8% and 10% as typed-in starting values when it is not opened from the card. Existing behaviour; left alone.
