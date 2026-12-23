# Nobody approves what they entered: plan

Status: **built on branch self-approval-guard (founder's go and four answers, 2026-12-22); not merged, not deployed; the database change has run on private test databases only.** Also approved while building: accept-as-relief needs two people. Severity: **medium**. Explain-back note: `self-approval-guard-explain-back.md`.

## 1. What is wrong

One person who holds both rights can enter an item and approve it alone, even when somebody else could have approved it.

| Item | Who holds both rights today | What the record keeps about who entered it |
|---|---|---|
| Overtime | Company Administrator, Payroll Admin | name only |
| Deduction | Company Administrator, Payroll Admin | name only |
| Other earnings | Company Administrator, Payroll Admin | **nothing** (only the audit log) |
| Arrears | Company Administrator, Payroll Admin | name only |
| Staff movement | Company Administrator, Operations, Superuser | name only |
| Staff exit | Company Administrator, HR Admin, Superuser | name only |
| Leave entered for somebody else | Company Administrator, HR Admin, Superuser | name only |

Leave already refuses your **own** leave. The gap is applying for another person and then approving it.

**What limits the harm today:** the payroll itself still cannot be approved by whoever prepared or submitted it. But that approver sees totals, not who entered and approved each line.

**Already guarded (not changed):** client portal uploads (the accepter cannot be the sender), loans, settlements, pay rates, detail changes, journals, invoices, sanctions, succession.

## 2. The rule proposed

The same rule you chose for sanctions (#194), using the same shared code (`src/lib/second-person.ts`):

- You do not approve what you entered. A different person approves it.
- If you are the **only** active person who could approve it, you may, with a written reason of at least 20 characters. The record is flagged "single holder". This is never available while anybody else holds the right.
- Rejecting or cancelling your own entry stays allowed.

## 3. Database change (needs your "go")

One reversible migration, adding empty columns only. No existing row is rewritten.

- Who entered, as a user account: overtime, deduction, other earnings (also a name), arrears, staff movement, exit, leave request.
- Who approved, as a user account, plus the single-holder flag and reason, on the same seven.
- A database check on each: an approved row cannot have the same account for both, unless flagged single holder.
- `down.sql` removes only what was added.

It goes on the private test database first. The development database only after a fresh backup and your separate approval. Nothing on the hosted database.

**Items already waiting** have no account recorded. The name is compared instead, as attendance approval does. Two people with exactly the same name could be refused wrongly; a third person would approve. Old other earnings record no name at all, so the rule cannot apply to them.

## 4. Files to change

- `prisma/schema.prisma` and the new migration.
- `src/server/services/inputs.ts`, `operations.ts`, `hr.ts`, `leave.ts`: record who entered; apply the rule at approval.
- `src/server/services/client-inputs.ts`, `loans.ts`, `settlements.ts`: they create already-approved lines from things that were separately approved. Checked, not changed unless the database check needs the names.
- `src/server/services/waiting-on-me.ts`: the bell must stop offering your own entry. `tests/integration/approval-inbox.test.ts` expects the old behaviour for these queues and will be updated.
- Approve buttons and their actions on the overtime, deductions, earnings, arrears, movements, exits and leave screens: ask for the reason from a single holder only.
- The person's own data export and erasure: include and remove the single-holder reason, as #194 does.
- Data dictionary, release notes, explain-back note.

## 5. Tests

Written first: `tests/integration/self-approval.test.ts`. For each of the seven items it enters through the screen's own function, then has the same person approve while a second approver exists; and it checks a different person still can. One more covers an item entered before the change.

To add during the build: the single holder (without a reason, with a reason, flagged); a holder who is switched off does not count; another company's people never count; the database check itself.

**Existing tests:** 19 test files call these approvals. A text search suggests 13 of them have one person doing both steps (19 places), 5 already use two people and 1 cannot be told without running it. This is an estimate, not a test run. As in #194, only who does the second step would change, every original assertion is kept, and each changed test is listed for you.

## 6. Steps

1. Migration and its round trip (up, down, up) on a seeded copy.
2. Pay inputs (overtime, deduction, other earnings, arrears) with screens.
3. Movement, exit and leave with screens.
4. The bell, the data export and erasure, documents. Full checks.

One pull request, or two (pay inputs first) if you prefer smaller reviews.

## 7. Questions for you

1. **The only person who can approve:** allow with a written reason and a flag, or refuse outright? Recommended: allow with a reason, as for sanctions, so a small company is not stuck.
2. **Include leave entered for somebody else?** Recommended: yes.
3. **Database check as well as the application rule?** Recommended: yes.
4. **Old items waiting:** compare by name, and let old other earnings through? Recommended: yes.
