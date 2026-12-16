# Payroll: Approve and Issue as two separate steps (plan, 2026-12-15)

**Status (2026-12-16): BUILT on branch `payroll-issue`; the migration is written, rehearsed on a copy of a verified backup, and NOT applied to any database (the development database is untouched). It waits for your separate go.** The original plan follows; the "Built" section at the end lists what changed from it. Critical module (pay, approvals, access control) plus a migration, so it waits for the founder's "go" (CLAUDE.md). Source: the founder's decisions of 2026-12-15: "Separate Approve from Issue. Approval authorises payroll; Issue releases payslips and other approved payroll outputs. Use separate permissions and audit records." and "Issue in the payroll workflow means releasing approved payslips and payroll statements. Client invoices must have their own independent Approve and Issue lifecycle" (invoices are phase E, not here).

## What I found (read from the code)
- **There is no Issue step.** A payslip becomes visible to the employee (`payslips/[id]/page.tsx`, `payslips.ts` line 82), to the client's people in the portal (`portal.ts` line 100, `portal/page.tsx`, `portal/payroll/[runId]/page.tsx`) and downloadable by staff (`payslipsZip`, line 91) **the moment the run reaches APPROVED**. Nobody decides to release them, and nothing records that they were released.
- **One permission already exists for handing out:** `payslip.distribute` (download all payslips, email them), held by HR Administrator, Payroll Administrator and Finance. Emails are recorded in `PayslipDelivery` (who sent, when, to whom, a checksum). But the employee and portal views do not use it, and "approved" is the only gate.
- **Approval** is `payroll.approve`, held by Finance (the checker). The run status order is DRAFT, CALCULATED, REVIEWED, PENDING_APPROVAL, APPROVED, LOCKED, PAID, RECONCILED, ARCHIVED (status order drives `isRunFrom` in many places, so I do not add a new status).
- Bank files and payment are separate controls (`payment.manage`, payment integrity P5) and are not changed.

## Proposed design (small, additive)
1. **Issue is a separate fact on the run, not a new status.** Three nullable columns on `PayrollRun`: `payslipsIssuedAt`, `payslipsIssuedBy` (name), `payslipsIssuedByUserId`. Unset = not issued.
2. **A new permission `payroll.issue`** (separate from `payroll.approve` and from `payslip.distribute`). Proposed holders: **Payroll Administrator** (the preparer issues what Finance has approved). Not Finance, not the platform administrator (added to `PLATFORM_ADMIN_NO_PAYROLL`). The Company Administrator holds it only if the company's existing role defaults already give them payroll powers; I will read that table before the build and list the result.
3. **A new action `issuePayslips(runId)`**: requires `payroll.issue`; the run must be APPROVED or later and not SUPERSEDED, in the caller's company; it sets the three columns once (a second call changes nothing and says "already issued by X on D"); it writes **one audit entry** (`PAYSLIPS_ISSUED`, ids and counts only, no names or amounts). There is no "un-issue": a payslip already read or emailed cannot be recalled, so a mistake is handled by a supplementary run, as today.
4. **What the gate covers ("approved payroll outputs"):**
   - the employee's own payslip view and download;
   - the client portal's payslips zip, register CSV and the run summary link;
   - the staff payslips zip and the email delivery (`payslip.distribute` still needed, and the run must also be issued).
   Not gated: a payroll officer's own view of the run page, the single-payslip PDF for staff with `payroll.view` (to check figures before issuing), bank files, statutory schedules (they have their own controls).
5. **The run page** shows "Approved, not yet issued" with an Issue button for people holding `payroll.issue`, and "Issued by X on D" afterwards. The People check and setup cards are unaffected.
6. **Supplementary runs** are issued the same way, separately.

## Migration (one, additive; needs the founder's separate go; dev database only, backup first)
- `ALTER TABLE "PayrollRun"` add the three nullable columns, plus a CHECK that a run can only be issued once it is approved (`payslipsIssuedAt IS NULL OR approvedAt IS NOT NULL`).
- **Preserve existing behaviour and data.** Runs already APPROVED or later are back-filled as issued at their approval time with `payslipsIssuedBy = 'Issued on approval (before the Issue step existed)'`. Without this, payslips employees can read today would vanish. The back-fill is the only data change; no other column or table is touched.
- Down script (guarded): drops the columns and the CHECK; refuses if any run was issued after the migration (a real issue record would be lost), succeeds if only back-filled rows exist.
- Procedure as for the error log: fresh backup and restore-check, rehearse up, down, up on a scratch restore, compare row counts and schema, then apply to the dev database only. Production and the hosted database are not touched.
- Impact: table `PayrollRun` only (dev has 4 runs). Anything that reads `PayrollRun` is unaffected by three extra nullable columns; I will list every reader of `isRunFrom(...,"APPROVED")` for payslip content (about six, above).

## Tests first
1. Before issue: the employee's payslip is not found; the portal says "still being prepared"; the staff zip and the email refuse with a message that says to issue first; the run page shows the Issue button only to `payroll.issue`.
2. After issue: all of those work. Issue twice changes nothing and says who issued it.
3. Permission: Finance (approver), HR Administrator, Auditor, an employee and the platform administrator are refused; Payroll Administrator is allowed. Another company's run is "not found". A run that is not approved, or is superseded, cannot be issued.
4. Audit: exactly one `PAYSLIPS_ISSUED` entry per issue, ids and counts only (a test fails if a name or amount appears).
5. Back-fill: after the migration on a copy of the dev data, every already-approved run is issued and the employee views are unchanged.
6. Golden datasets and every payroll test unchanged (nothing in the calculation is touched).
7. Mutation checks on the gate in each of the readers (skip the gate in one reader, a test fails).

## Explain-back (planned)
After Finance approves a payroll, nothing reaches employees or the client yet. The payroll officer reviews the approved run and presses Issue. From that moment employees see their payslips and the client sees the register, and the system records who issued and when. Example: November payroll approved on the 25th by Finance; the payroll officer issues on the 26th; a guard who looks on the 25th sees nothing, on the 26th sees the payslip. What could go wrong: forgetting to issue (employees wait): the run page and the "What needs you" panel show it. Tests prove the gate.

## Questions for the founder
1. **Who holds `payroll.issue`?** Proposed: Payroll Administrator only.
2. **May the person who approved also issue** (a small company with one payroll person)? Proposed: yes only if that person holds both permissions, and the audit entry records both steps by the same person; no separate rule.
3. **Back-fill existing approved runs as issued** so nothing employees can read today disappears (proposed), or leave them not issued and have the payroll officer issue each one?
4. **Anything else to gate:** payslip email stays a separate step after issue (proposed). Any other output you consider "issued" (a year-end tax certificate, the payroll register for the owner)?
5. **Go** for the plan and the migration, with the procedure above?

## Built (2026-12-16): what differs from the plan above, and the evidence
**Differences from the plan, each for a reason found in the code:**
1. **The client portal's review page is NOT gated.** In a bureau, the client reviews an approved payroll and approves it before it can be locked (`portal.ts`, `loadForDecision`). Gating the review on Issue would break that. Only the downloads (register CSV and payslips zip) wait for Issue. The plan said the "run summary link" would be gated: that was wrong.
2. **An issued payroll cannot be sent back.** An approved, unlocked payroll can be returned for correction (by the approver or by the client). Once a person has issued it, employees may have read their payslips, so "Return for correction" is refused and a supplementary payroll is the way to correct it. A payroll that only the migration back-filled can still be sent back, and that clears the mark.
3. **The database CHECK is "when and by whom are recorded together", not "only an approved payroll can be issued".** A CHECK naming statuses would silently refuse issuing if a status were added after Archived (the exact risk `run-status.ts` warns about). The approved-or-later rule is in one tested function (`src/lib/payroll/issue.ts`) built on the shared status order.
4. **The Company Administrator holds `payroll.issue`** (it already holds approve, lock and run). Finance, HR, Auditor, Operations, the platform administrator, employees and client users do not. Your answer 2 (the approver may also issue only if they hold both rights) therefore applies to the Company Administrator; the audit entry records `alsoApprovedIt`.

**Files:** `src/lib/payroll/issue.ts` (pure rules), `src/server/services/payroll-issue.ts` (the `issuePayslips` service), the gates in `payslips.ts` (single payslip for an employee, zip, register, email, portal downloads via one shared check) and `payroll.ts` (the employee's payslip list, send back), the `payroll.issue` permission, the action `issuePayslipsAction`, the run page (status line, Issue button, delivery panel only after issue), the portal run page (download links only after issue), the payslip page, schema (three nullable columns), migration `20270220090000_payroll_issue` with a guarded `down.sql`.

**Evidence:**
- Tests first: 16 new tests (8 unit, 8 integration) were written before the service and failed (the integration file could not import the missing service). The two existing payslip and portal test files build approved payrolls straight in the database, so their set-up now marks the payroll issued; none of their assertions changed.
- Full suite on a fresh private database: 496 files, 6,251 tests passed, exit code 0 (golden datasets included). Type check and eslint clean.
- Mutation checks, 11 of 11 caught by a failing test: employee gate, "not issued" gate on zip/email/register, employee payslip list, permission check, "already issued" refusal, audit action name, send-back refusal, send-back clearing, platform administrator exclusion, superseded refusal, the `alsoApprovedIt` record.
- Migration rehearsal on a copy of backup RP10 (verified restore, encrypted copy checked): back-fill marked all 3 approved-or-later payrolls (2 locked, 1 paid) as issued at their approval time, none other; up, down (refused while a person's issue existed, then allowed), up again: row counts, schema and constraints identical to before after the down, and the re-up identical to the first up. Scratch database dropped; the development database still has no new columns.
- **Not done:** no browser check of the run page or the portal page (the preview tool uses the development database, which has no migration yet); the person-facing screens are verified only by type check and by the service tests behind them.
