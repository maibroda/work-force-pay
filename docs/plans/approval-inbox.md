# Approval inbox and bell (step 1 of the administrator privileges and approvals specification)

Founder's specification of 2026-12-22, and the founder's "i accept" the same day to these four safeguards:

1. The platform administrator (Superuser) keeps no payroll run, approval or payment right (founder decision D1, 2026-12-11).
2. Welfare cases stay with HR only (founder decision 2026-11-10).
3. The Superuser opens another company only through time-limited support access.
4. An administrator override (a later step) acts only on other people's queues, with a reason, never on the administrator's own transaction.

## What step 1 does

- A bell at the top of every page with the number of things waiting for the signed-in person, checked every 30 seconds while the page is in view.
- A list behind it: heading, department, the record's own number or dates, who raised it, the date, and a Review link.
- The dashboard card "What needs you" now covers the same queues as the bell (it covered five).
- **No permission changes, no database change, no new dependency.** It reads; it writes nothing.

## How it decides what to show

It extends `src/server/services/waiting-on-me.ts`. A queue is shown only to someone who may open its page and decide in it, and each queue repeats the separation rule of its decision function
(named in a comment beside it), so nobody is offered an item they would be refused for. The list carries no employee name, amount, identifier or typed text.

Where a role permission is not enough, the service asks the same question the decision asks: a named approver (minimum wage, feature activation), a named probation decider, a supervisor's own
site (leave, worked hours), and the HR or Finance place on a statutory rule.

## Not in step 1

- Read and unread, and notification history (step 2, needs a migration). Nothing is stored now, so there can be no duplicate notices; a decided or reassigned item simply drops out.
- Administrator dashboard with all pending approvals, overdue items and turnaround (step 3). The bell shows what waits for **you**, not everyone's queue.
- Permission changes (step 4) and override with reason (step 5).
- Not in any queue: sales quote and price approvals (no "submitted for approval" state), the client portal's payroll approval (external users), module requests (they have their own banner), and
  sign-offs that are a step in a process and not a request (payroll tie-out, period close, attendance lock).
- There is no separate "authorise payment" approval in the app, so there is no such notice.
- No deadlines or escalation except the legal due date on data access requests.

## Limits to know

- A rule changed in a decision function must also be changed in the queue. `tests/integration/approval-inbox.test.ts` has one case per queue and fails if a queue has no case.
- Each check counts every queue the person may decide. It is light per queue, but an administrator has about 50; if it proves slow on the host, cache the number per user for some seconds.
- A polling check does not keep a session alive: the session ends at its fixed time.
