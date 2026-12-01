# Explain-back note: piece C3, waiving a balance, the notice date and the leaver's exit settlement

Piece C3 (the last piece) of `hourly-holiday-recovery-plan.md`, on the founder's "go C3" and his answers of 2026-11-23. It finishes the recovery of overpaid holiday pay (an approved holiday adjustment with a **negative** net difference): how a balance is **given up**, how the person's **notice** is recorded, and how a **leaver's** balance reaches the exit settlement. The recovery itself stays **off by default and must not be switched on for a production company until the legal and payroll-tax review of deductions from wages (item P6 of the review register) is recorded.** One migration (a status, five waiver columns and one link column), reversible.

## What it does, step by step

1. **Waiving the balance.** Someone with the payroll approval right who is **never the person who reviewed the adjustment and never the person it is about** waives the balance still owed, **with a reason** (at least three letters). The adjustment becomes **waived**, with who, when and **how much was waived** (the balance at that moment). The reason is kept on the record and **never in the audit log**, which holds ids and numbers only. Only an approved overpayment, or one being recovered, with a balance still owed, can be waived; the decision is final. This works whether or not the recovery switch is on (it takes nothing from anyone).
2. **What a waiver leaves alone.** **What was already taken stays taken.** A payroll that holds a cut for the adjustment, calculated again, takes the **same cut again** (a waiver gives up only what was still owed), and later payrolls take nothing. The late shift stays **settled by the adjustment** and is never paid again (founder's answer to question 8).
3. **The notice date.** A person with the payroll right records the **date the person was told** about the recovery (not in the future; it can be corrected; every change is audited with the date). It blocks nothing. Once filled, the payslip's Recovery line says "told on <date>".
4. **The leaver.** On an exit settlement, the preparer can click "Recover the overpaid holiday pay": one **manual Recovery deduction line** is added for the **balance still owed** on each overpayment (only while the recovery switch is on). It is **never taken silently**: the settlement's preparer and approver go through it like any manual line and can **remove** it; a removed line leaves the adjustment open (it can still be waived). A second click adds nothing.
5. **On release** of the settlement, the line becomes a normal Recovery deduction in the payroll period (as for loans), a **cut is recorded against the settlement**, and the adjustment becomes **recovered**. If a payroll recovered or waived part of it since the line was added, the **release is refused** with a plain message (remove the line and add it again), so nothing is ever taken twice.
6. **The screens.** The Holiday adjustments list shows "Person told on…", "Waive balance" (not for the reviewer or the person: it says another approver can) and "Record notice given", and, once waived, how much and by whom. The settlement page shows an offer, with the amounts and holiday dates, when a leaver still owes overpaid holiday pay.

## Where each rule comes from

The founder's answers of 2026-11-23: waiving needs a separate approver who is neither the reviewer nor the person (question 5); a leaver's balance goes to the exit settlement as a manual line for its own approver (question 6); the shift stays settled (question 8); a notice date field the payslip shows when filled (question 4, no block).

## Worked example (invented figures)

A guard was overpaid **4,000.00**. April recovered **2,666.40** (the cap). **(a)** The company decides not to chase the rest: an approver who did not review it waives it, giving a reason. **1,333.60** is waived, the 2,666.40 stays taken, April calculated again still takes 2,666.40, May takes nothing. **(b)** Instead the guard resigns: the settlement offers **1,333.60**; the preparer adds it, the approver keeps it, and on release it is a Recovery deduction and the adjustment is **recovered**. If instead a payroll had taken another 500.00 after the line was added, the release is refused until the line is added again at 833.60.

## What could go wrong

- **A settlement deduction is not limited by the 33.33% cap** (like loans, it goes through the settlement's own approval): the cap protects ordinary payrolls, the settlement's approver decides the rest. The legal review (P6) should say whether that is acceptable.
- **The waiver approver is only separated from the reviewer and the person**, as decided; the person who approved the shift is not excluded.
- **A line removed from a settlement is not a waiver**: the balance stays owed until someone waives it.
- **The cut for a settlement is recorded when the settlement is released**, not when the payroll takes it (as loans do).

## Which tests prove it

`tests/integration/holiday-recovery-waiver.test.ts` (9): waiving the whole balance (status, who, when, amount, reason on the record and not in the audit, list shows nothing owed, the shift stays held); waiving only the balance still owed after a cut; the reviewer, the person, someone without the right and a missing reason refused, nothing changed; only an overpayment with a balance can be waived (not proposed, rejected, recovered, already waived, positive, another company's); the notice date (stored, audited, corrected, future/bad date/no overpayment/no right refused); the settlement offer (off: refused; on: one manual line for the balance, audited, a second click adds nothing, removing leaves the adjustment open); only the part still owed is offered; release (deduction, cut against the settlement, recovered, audited, listed); and release refused when the balance changed. `tests/integration/holiday-recovery-waive-pay.test.ts` (2): a waived adjustment keeps its April cut when April is calculated again, May takes nothing, it stays waived, the payslip line carries "told on <date>"; waiving before any payroll takes nothing, and a supplementary payroll still never pays the shift.

## Migration and rollback

`20270112090000_holiday_recovery_waiver`: one enum value, five columns on the adjustment, one column on the settlement line. `down.sql` drops them; **it is destructive once used** (the waiver records are lost, waived adjustments return to approved, and the settlement links are lost), so use it only to roll the whole database back, after a backup. Round-tripped on a throwaway database.

## Legal and policy dependencies

Item P6: consent, notice, the cap and treatment on exit (including settlement deductions) are for the adviser. **Not a legal statement.**
