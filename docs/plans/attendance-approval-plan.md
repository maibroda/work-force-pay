# Attendance approval and correction history (audit gaps G1 and G2): plan for your "go"

Written 2026-12-04. Nothing in this plan is built yet. It touches what pay is calculated on, the approval of payroll, the audit trail and access control, and it needs one migration, so under the project rules it waits for your "go".

## 1. What you decided (2026-12-04)

1. **Who approves attendance:** the Operations role. (A new permission, `attendance.approve`, given to Operations only.)
2. **Separation:** the person who approves a day can never be the person who recorded it. Enforced on the server and tested.
3. **Unapproved days:** they still count when payroll is calculated, but payroll **cannot be approved or locked** until they are approved.
4. **Corrections:** every correction keeps the original in a history (who, when, why, old and new values) and needs a reason. Correcting an approved day sends it back to "waiting for approval".

## 2. How I read your answers (please confirm or change each)

| # | What I plan | Why |
|---|---|---|
| A | **A switch per company, "Attendance approval required", OFF by default**, set the same way as the existing invoice-approval switch and audited. | Switched on for everyone, payroll approval would block for every existing company until all their days were approved. Your rule 8 says new controls start OFF until you turn them on. With the switch OFF nothing changes for anyone, except that the correction history is quietly kept (no reason asked). |
| B | **Days already in the database, and days recorded while the switch is OFF, are marked "Not required"**, which payroll treats like approved. I told you they would be marked "approved"; I would rather not claim a person approved something nobody approved. | Honest records. Pay for past payrolls does not change. |
| C | **When you switch it ON**, days in months whose payroll is not yet approved become "Waiting for approval", so the current month is covered. Approved, locked and paid months are untouched. | Otherwise the month you are working in would slip through. |
| D | **Days written by the leave feature from an approved leave request count as approved automatically.** | Leave already has its own approval. |
| E | **"Blocked" means a hard stop with no override, in two places:** when a payroll is submitted for approval and again when it is approved. The message says how many days are waiting and at which sites. | Operational records freeze once a payroll is approved, so these two points cover every moment attendance can still change. Payroll still calculates so you can see the figures. |
| F | **A correction needs a reason only when the switch is ON.** Saving the same data again is not a correction: nothing is recorded and the approval stands. | Keeps today's behaviour for companies that have not switched it on. |
| G | **The location-exception action "move to the assigned site" is a correction too:** it writes history and sends the day back for approval; its existing note is the reason. | It changes the site and so the billing. |
| H | **Risk to be aware of:** because only Operations approves and never the recorder, a company needs two people who can act. The normal flow works (supervisors record, Operations approves). If an Operations user corrects a day, another Operations user has to approve it. A company with a single Operations user cannot approve its own corrections. | A direct result of your answers; I have not worked around it. |

## 3. What changes

**Database (one migration, with a reversing `down.sql`, tested up, down and up again on a seeded copy):**
- `WorkRegister` (the attendance table) gains: approval status (Not required, Waiting, Approved), who and when approved, and the recorder's user id (today only a name is kept, so "approver is not the recorder" could not be enforced).
- New table `AttendanceRevision`: one row for every correction (who, when, why, the full row before and after). **Append-only:** a database trigger refuses any update or delete, like the other protected tables.
- `Organization` gains the switch (`attendanceApprovalRequired`, default false).
- `down.sql` removes all of it. **Destructive once used:** it deletes the approvals and the history. It will say so at the top.

**Code:**
- `attendance.approve` permission (Operations only), with a test for every role.
- `recordAttendance` (the one function every entry route uses: manual, CSV, monthly, supervisor) writes the history, requires the reason when the switch is ON, sets "Waiting" or "Not required", and records the recorder's id.
- New `approveAttendance`: approves chosen days; refuses days you recorded yourself, days in a frozen payroll month and days of another company; audited.
- `submissionBlockers` and `approveRun` (payroll): the hard stop in E.
- `resolveMismatch`, `leave.ts`: as in G and D.
- A service to turn the switch on and off (audited), and the lookup for "days waiting by site and month".

**Screens (second pull request):** an "Attendance approval" page for Operations (filter by month and site, approve selected or all days waiting except your own), a reason box where a day is corrected, the switch in settings, and the history shown on a day.

## 4. Worked example (invented figures)

A supervisor records Guard A as present all of March (31 days) at Site 1. With the switch ON the 31 days are "Waiting". Payroll is calculated: Guard A is paid 31 days. Submitting the payroll is refused: "31 attendance days at Site 1 are waiting for approval." An Operations officer, who is not the supervisor, approves the 31 days. The payroll can now be submitted. Later the supervisor finds day 5 was an absence and corrects it, writing "Guard was on sick leave, certificate seen": the original (present, 12 hours) is kept in the history, day 5 goes back to "Waiting", and the payroll cannot be approved until Operations approves day 5 again.

## 5. Tests (written first, each failing without the change)

Every role's right to approve; the recorder cannot approve their own day; another company's days are never approved or listed; a frozen month cannot be approved into; a correction without a reason is refused when the switch is ON and allowed when OFF; the original survives in the history and cannot be changed or deleted (the database refuses); an identical re-save records nothing; a corrected approved day goes back to waiting; payroll cannot be submitted or approved with days waiting and can once they are approved; the same payroll with the switch OFF is unchanged to the kobo; existing attendance is "Not required"; leave days count as approved; the location-exception correction. Plus the whole existing suite, unchanged.

## 6. How I would deliver it

Two pull requests, each with your "go" first: **(1) the engine** (migration, services, payroll stop, tests, explain-back note, release notes, data dictionary) and **(2) the screens**. Splitting keeps each one small enough for you to read.

## 7. Not doing

Clock times, shifts and rosters (G3, G5), the leave-conflict check (G4), approving by the client's representative, bulk approval from a mobile device, and any change to how pay is calculated.

## 8. Built in the engine pull request (2026-12-04), and what changed from this plan

Built on your "go" and the specification you pasted with it. Where the pasted specification and your four earlier answers differ, your earlier answers were kept and the difference is listed.

**Taken from the pasted specification:** the switch records the day it was turned on; days before that date stay "not required" (so a day is never falsely marked approved), recorded days on or after it start "waiting"; approved leave days count as approved at once; a save that changes nothing is not a correction; with the switch on a correction needs a reason, with it off it does not; an approver can withdraw an approval ("unapprove"); payroll is stopped by a hard block with no override; only a settings administrator turns the switch on; every approval, withdrawal and correction is audited and kept in the history.

**Kept from your answers (the paste differs):**
1. **Who approves:** Operations, not "a manager or HR administrator". **Update 2026-12-04, on your answer to the question:** the Company Administrator may approve too (never the platform's super administrator), under the same rules, so a company with one Operations user is not stuck.
2. **Payroll still calculates** with waiting days; it is **submitting, approving and locking** that is blocked (the paste says the Run button is disabled). You said "count them, but block approval".
3. **Editing an approved day:** an edit with a reason sends it back to waiting; it does not require withdrawing the approval first (the paste says "unapprove first"). Withdrawal exists as a separate action.
4. **Changing the switch while a payroll is open** is allowed: the switch only affects submitting and approving, and days before the start date are never held.

**Explain-back note (attendance approval and history).**
1. When a company switches approval on, it picks a start date (today unless it types one). From that date, the days already recorded in months whose payroll is not yet approved are marked "waiting"; earlier days and approved or locked months stay as they were, marked "not required". Days that an approved leave wrote count as approved.
2. From then on, every day a supervisor or officer records starts "waiting". The Operations role approves days; nobody who recorded or last corrected a day can approve it, and the server refuses it. Approval is all or nothing.
3. Payroll is calculated as before, with waiting days counted as worked. Submitting, approving and locking a payroll are refused while any day of its pay period is waiting. The message gives the number of days and the sites. There is no override.
4. Saving a day that already exists with the same values does nothing. Saving different values is a correction: the old and new values are kept with who, when and why, the day goes back to waiting, and the corrector can no longer approve it. The database itself refuses to alter or delete the history.
5. Worked example (invented figures): Guard A is recorded present for the 31 days of March at Site 1 by a supervisor. All 31 days are waiting. The payroll is calculated at 31 days' pay. Submitting it is refused: "31 attendance days are waiting for approval (Site 1: 31)". An Operations officer approves the 31 days; the payroll can be submitted. The supervisor then finds day 4 was an absence and corrects it with the reason "Absent per site log": the original (present, 12 hours) stays in the history, day 4 waits, and approving the payroll is refused ("1 attendance day is waiting") until Operations approves day 4 again. If the same officer who made the correction tries to approve it, the server refuses.
6. What could go wrong: a company with one Operations user cannot approve that user's own corrections (question 1); a day dated before the start date stays "not required" even if corrected later; a month whose payroll is approved can no longer be changed or approved (as already true for attendance).
7. Tests that prove it: `tests/integration/attendance-approval.test.ts` (every role refused, recorder refused, other company refused, closed month refused, reason rules, original kept and history immutable, identical save changes nothing, location-exception and leave cases, CSV and monthly entry, and a full payroll that is blocked, released and blocked again) and `tests/unit/attendance-approval.test.ts`.
