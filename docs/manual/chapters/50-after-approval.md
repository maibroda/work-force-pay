---
title: After approval: payslips, payment and closing
summary: Issuing payslips, making payment batches and bank files, remittances, and correcting a locked month.
audiences: [payroll_officer, approver]
order: 50
journey: payroll
status: draft
---
# After approval: payslips, payment and closing

## Issue the payslips

Approving does not show anyone their payslip. On the run page, press **Issue payslips**. A Payroll Administrator or a company administrator does this. Employees and the client can then see the payslips.

This cannot be undone. An issued payroll cannot be sent back for correction.

Once issued, the **Payslips** section of the run lets you **Download all (zip)**, and email them if your company has switched emailing on. Every download and email is recorded.

## Pay the salaries

WorkforcePay does not pay anyone. It makes the lists your bank needs.

1. Lock the payroll (see [Approving and locking](/help/approving-a-payroll)).
2. Press **Create payment batches**: one batch for each bank that people are paid into.
3. Open **Bank payment file**, choose the paying bank and press **Download file**. Check the bank codes against your bank's upload guide before the first file you send. The file lists only payments still waiting to be paid: none that is paid, failed or refused. One you have sent but not yet marked paid is listed again, so mark it before you make another file.
4. Where your company requires a payroll review, Finance or a company administrator who did not prepare, submit or approve the payroll now presses **Certify reconciled before payment**. No batch can be marked paid until then, and no single payment can be recorded as paid, whether by **Paid late** or by a statement line.
5. Upload the file to your own bank and authorise the payment there.
6. When the bank confirms, open [Payment batches](/payments/batches) and press **Mark paid**.
7. Where your company requires a review, now prove the payment. Open [Salary payment reconciliation](/payments/reconciliation), choose the batch, paste your bank statement and press **Match**. Give each line the columns account_number, amount, reference and status, with PAID as the status. **Mark paid** alone is not proof. A line with no status ticks the payment but does not prove it; paste it again with the status. Where a statement cannot match a payment (for example, it has no account number), someone who did not press **Mark paid** opens [Payment transactions](/payments/transactions) and uses **Confirm with bank reference**.
8. Then press **Record tie-out** on the run page. It waits until every payment is marked paid, and it is refused unless the payslips, the accounts and the payments agree to the kobo. A failed or returned payment has to be paid again first. A rejected one has to be paid again to corrected bank details. Where your company requires a review, someone other than whoever pressed **Mark paid** does this.

Where your company does not require a payroll review, a tie-out is not proof of payment. Check your bank statement yourself.

The file uses the account details held when the payroll was calculated, so changing a person's record afterwards does not change it. If people cannot go in the file (for example, a missing account number), the page lists them. Download the file without them and pay them separately; who was left out is recorded. Put their records right before the next payroll.

## A payment the bank rejected

Mark it **Rejected** when the bank refused it because the details are wrong. It cannot be tried again as it was.

1. On the employee's record, ask for the bank details to be changed (**Request a change**). A second person approves it.
2. Open [Payment transactions](/payments/transactions) and press **Pay again** on the rejected payment. The button shows the last four digits of the account it will go to. Someone who did not ask for the change presses it.
3. A new payment for the same amount is made in a new batch. Pay it like any other: bank file, **Mark paid**, statement.

The rejected payment stays on the list. The locked payroll and its payslips keep the old account, because that is what was approved. Where your company requires a review, the corrected payment is not certified a second time before it is released: check the account yourself.

If the person has left, you can still do this: while their rejected payment is unpaid, a change to their bank details, and nothing else, can be asked for by someone who manages employees. The person themself and the client's HR contact cannot.

### Paid by cheque, cash or a separate transfer

Where the details were right and the bank still refused, and you paid the person some other way, record it. It takes two people.

1. On [Payment transactions](/payments/transactions), open **Paid outside the bank** on the rejected payment. Give the cheque, receipt or transfer reference and say why, then press **Send for approval**. This needs the right to manage payments.
2. A different person who can approve payroll checks the proof and presses **Approve**, or **Decline** with a reason. Whoever prepared or submitted the payroll cannot approve, only decline. Nobody does either for their own pay.
3. On approval the payment reads **Paid**, labelled **Paid outside the bank**, and the reference is its proof, so the payroll can be tied out. The reference shown under **Bank ref.** is then your cheque, receipt or transfer number, not the bank's.

Approval needs what **Mark paid** needs: no open payment hold or critical finding, certification where your company requires a review, and payments that still add up to what was approved. It is refused in a demo company. While a request waits, **Pay again** is closed for that payment: it may already have been paid. Use this only for money the person is owed and has received; it does not cancel a payment.

## A salary the bank sends back

Sometimes a payment reads **Paid** and the bank later returns the money, for example because the account is closed.

1. On [Payment transactions](/payments/transactions), open **Sent back by the bank** on that payment. Give the bank's reference for the return and why, then press **Record the return**. This needs the right to manage payments. The person who released the batch cannot do it, and the same reference cannot be used twice.
2. The payment now reads **Returned**. The salary is owed again, and the payroll cannot be tied out until it is paid.
3. Change the person's bank details and have the change approved, then press **Pay again**. Someone who did not record the return and did not ask for the change presses it.

If it was paid by cheque or cash instead, use **Paid outside the bank**, as for a rejected payment. Recording a return posts nothing to the accounts: ask your finance adviser how to treat it. On an archived payroll, reopen the accounting period first.

## Payment holds

**Create payment batches** can be refused because of a payment hold: for example, a person with no usable bank details, or one account number used by two employees. Open [Payment batches](/payments/batches). Under **Payment holds**, press **Release hold** and write why it is fine (at least 10 characters). It must be someone who did not prepare, submit or release the payroll. Then create the batches.

Releasing a hold does not correct anyone's record. A person with no bank details gets a batch of their own, shown as UNKNOWN BANK. Do not mark that batch paid until they have really been paid another way. Where your company requires a review, a payment with no account number cannot be matched to a statement, so correct bank details before you calculate.

### A payment that was tried again and then shows as paid

If a failed payment was tried again and the bank later shows the **first** one as paid, record it: the app keeps what the bank says. It then puts a hold on the payroll, because the person may be paid twice. While the hold is open, no batch is released, no bank file is made, and the payroll cannot be tied out or waived.

Before you press **Release hold**, check your bank statement for both payments. If the new one has not been sent yet, do not send it at your bank without confirming that the first one really arrived or came back. If both were paid, write how the extra pay will be recovered.

## Statutory remittances

Press **Generate remittances** on the locked run. Once the payroll is paid or tied out, that button is gone: press **Generate** beside the run under [Statutory remittance](/payments/remittance) instead. The schedules are on the same page; when you have paid one, press **Mark remitted** and give the reference.

## Close the month

On [Payroll periods](/payroll/periods), Finance or a company administrator presses **Close period** on a locked or paid month.

## Practice companies

In a demo company the names and numbers are invented, so the bank file, **Mark paid**, recording a payment as paid (**Paid late** or a statement line) and the remittances are refused. A tie-out there does not wait for payment.

## Correcting a locked month

A locked payroll is never edited. Use [Supplementary payroll](/payroll/supplementary): choose the locked period, describe the correction and press **Calculate supplementary run**. It pays what was not in the locked payroll, such as approved arrears, overtime, earnings and deductions for that month, and goes through approval like any payroll.

## When the app refuses

| If you see | What to do |
| --- | --- |
| "Payslips can be issued once the payroll is approved." | Approve it first. |
| "Already issued." | The message says who issued them and when. |
| "Payments can only be generated from a locked payroll." | Lock it first. |
| "Payment batches already exist for this payroll run." | Open Payment batches. |
| "has a payment hold" | See Payment holds above. A hold, like an open critical finding, also stops a payment being recorded as paid. |
| "so someone else has to release this hold" | Ask someone who did not prepare, submit or release the payroll. |
| "open payment hold" | Release each hold on Payment batches, then tie out or waive. |
| "This payment has changed since you opened it" | Open the page again: the payment was recorded as paid, or already tried again. |
| "This is a demo company" | Practice companies cannot pay or file anything. |
| "have not been reconciled before payment" | Someone independent must certify the payroll first. If you were uploading a statement, nothing on it was recorded: paste it again afterwards. |
| "someone else has to certify it before payment" | Ask a Finance or company administrator user who did not prepare, submit or approve it. |
| "No bank payment file has been made for this payroll" | Download the file first, then certify. |
| "not marked paid" | Mark every payment batch paid, after the bank confirms. Then record the tie-out. |
| "no bank evidence yet" | Match the bank statement with PAID in the status column, or use **Confirm with bank reference** on Payment transactions. Then record the tie-out. |
| "You released a payment on this payroll" | Someone else records the tie-out. |
| "Create the payment batches for this payroll first." | Then make the bank file. |
| "has already been marked paid, so a payment file is not made again" | No new file is made for a paid payroll. |
| "Nothing on this payroll is waiting to be paid" | Every payment left is failed or refused. Try a failed one again, or pay a rejected one again, then make the file. |
| "can be paid again once corrected bank details have been approved" | Request the change on the employee's record and have it approved. |
| "You asked for this change to the bank details" | Someone else presses **Pay again**. |
| "A request to record this payment as paid outside the bank is waiting" | Someone who can approve payroll approves or declines it first. |
| "Supplementary payroll is only for locked periods" | The month is still open: recalculate it instead. |
| "There are no approved, unprocessed adjustments for this period." | Enter and approve the arrears, earning or deduction first. |
