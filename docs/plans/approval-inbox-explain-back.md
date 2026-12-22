# Explain-back: the approval inbox and bell

1. When a page is open, the bell asks the server every 30 seconds: how many things are waiting for me?
2. The server takes who you are from your sign-in, never from the browser, and reads your company only.
3. It looks only at queues whose page you may open and whose decision you hold the right to make.
4. In each queue it leaves out what the decision would refuse you: your own request, a payroll you prepared, your own leave or pay.
5. The rules are copied from the decision functions (named beside each queue), not invented; deciding still goes through those functions, which check again.
6. Opening the bell lists the items with the record's number or dates and who raised it. No employee names, amounts or bank or tax numbers are sent. A sickness item gives no employee and no dates, and is read through the sickness service, so it is not a look at anyone's sickness and is not written to the record of access.
7. Nothing is written, so nothing about pay, the audit log or a bank file can change.
8. Worked example: Ada raises a loan LN-7 for ₦200,000. Bola, another approver, sees 1 in the bell and "Loan approval required, LN-7, from Ada". Ada sees nothing for it. A user of another company sees nothing. When Bola approves or rejects it, Bola's number returns to 0 within 30 seconds.
9. What could go wrong: a decision rule changes and its queue is not updated, so someone is offered an item they will be refused for (the decision still refuses), or misses one.
10. Proof: `tests/integration/approval-inbox.test.ts` (one case per queue: other approver sees it, raiser does not where refused, other company and staff never) and `tests/unit/approval-inbox.test.ts`.
