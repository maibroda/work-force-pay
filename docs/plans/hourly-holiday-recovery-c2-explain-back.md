# Explain-back note: piece C2, the payroll recovers an overpayment of holiday pay (THIS CHANGES PAY)

Piece C2 of `hourly-holiday-recovery-plan.md`, on the founder's "go C2" and his answers of 2026-11-23. **When a company's recovery switch is ON, a regular payroll takes money out of a person's pay.** The switch is OFF by default, and recovery **must not be switched on for a production company until the legal and payroll-tax review of deductions from wages (item P6 of the review register) is recorded.** No migration: the tables and the switch came with C1 (#276). Piece C3 (waiving a balance, the hand-off to the exit settlement, and recording the notice date) is NOT built.

## What it does, step by step

1. **Who is recovered from.** An approved holiday adjustment with a **negative net difference** (the person was paid more as "holiday not worked" than the shift they worked is worth), while the company switch is ON. Several for one person share the payroll's room, **oldest holiday first**.
2. **Which payroll takes it.** The **earliest open period** after the period of the adjustment's latest earlier cut (or after the period that paid the day, when nothing has been taken). So two open payrolls never take the same overpayment at once, and a later payroll cannot jump ahead of an earlier one.
3. **How much.** After the pay engine has worked out the person's total earnings, PAYE, pension, NHF and the other deductions, the payroll takes the **smallest** of: what is still owed; **the cap** (the payroll rule's 33.33% of total earnings, rounded half up once, **less the other deductions already in the payroll**); and **what keeps net pay at zero or above**. The balance is what is owed less the cuts of the **earlier** periods. What is not taken is **carried to the next payroll**.
4. **How it shows.** A normal **"Recovery" deduction** on the payslip: "Recovery - holiday adjustment (date); NGN X still owed". It uses the existing deduction type, so the general ledger posts it to the existing Recovery account, and net pay and the bank payment amount follow the payslip.
5. **What is recorded.** One **cut** for each adjustment and payroll run, linked to the run and the person's record, with the balance after it. The adjustment becomes **recovering** (part taken) or **recovered** (nothing owed); its status always follows the cuts. Every new or changed cut, and every change of status, is audited with ids and numbers only.
6. **Calculating the same payroll again replaces its own cut and never adds to it**; the same cut is not audited twice; and a payroll that already completed an adjustment still takes the same cut again when it is recalculated.
7. **Findings.** A **warning** in every payroll while a balance remains (taken, why it was limited, what is still owed). A person with an overpayment but **no pay in the payroll** gets a warning that nothing was recovered and what is still owed.
8. **The late shift stays settled.** While an adjustment is waiting, approved, applied, **recovering or recovered**, a supplementary payroll never pays that shift. **Supplementary payrolls take no recovery.**
9. **Switch OFF** (the default): nothing is taken and the earlier critical finding ("recovery is not available yet") is raised as before.
10. **The screens.** The Holiday adjustments list shows what has been recovered and what is still owed; the Hourly pay page's switch text now says what the switch does.

## Where each rule comes from

The founder's decision of 2026-11-21 and his answers of 2026-11-23: the cap is real for this recovery only, net pay never goes below zero, regular payrolls only, the rest is carried forward, the shift is never paid again.

## Worked example (invented figures)

A guard was paid 8,000.00 for a holiday as a day not worked, then worked 2 hours of it (worth 4,000.00): the adjustment is approved at **-4,000.00**. April's total earnings are 8,000.00, so the cap is **2,666.40** (33.33%). April takes **2,666.40**; **1,333.60** is still owed and a warning says so. May (also 8,000.00 of earnings) takes the **1,333.60**; the adjustment is **recovered**. In total 4,000.00 was recovered. If a 2,000.00 penalty is already in April's payroll, the cap leaves **666.40** for the recovery, and 3,333.60 stays owed.

## What could go wrong

- **It takes money from pay**: that is the point, and why it is off by default and gated by the legal review.
- **A later payroll can be stale.** If April is recalculated and takes a different cut after May was calculated, May's cut is only corrected when May is calculated again. Recalculate the later open payrolls after changing an earlier one.
- **The cap is measured as the existing warning measures it** (other deductions over total earnings); when the half-up rounding of the cap lands a half kobo high, the existing "deductions exceed 33.33%" validation warning can show for a payroll that is exactly at the cap. It is a warning only.
- **No open period** after the cut's period: the balance simply waits (no escalation is raised for a recovering adjustment; the approved ones with no open period are still escalated).
- **Not built:** waiving a balance, the leaver hand-off, recording the notice date (C3).

## Which tests prove it

`tests/unit/holiday-recovery.test.ts` (14): the cap rule and the sharing of one payroll's room between adjustments. `tests/integration/holiday-recovery-pay.test.ts` (6): switch OFF takes nothing and keeps the finding; switch ON takes 2,666.40 as a Recovery deduction with the record, net pay, cut, status, audit and finding right, and recalculating changes nothing; the order across payrolls (May first does nothing, April then May, recovered, totals unchanged on recalculation, the list shows recovered and owed); a person with no pay; supplementary payrolls take no recovery and never pay a recovering or recovered adjustment's shift; other deductions use up the cap first. **One of the six first failed on a real bug of mine (a completed adjustment dropped its own cuts on recalculation), which is now fixed and tested.**

## Migration and rollback

None. (C1's `down.sql` is destructive once recovery has been used.) To stop recovery, switch it off: payrolls calculated afterwards take nothing, and a payroll that already took a cut keeps it until it is recalculated, when its cut is removed.

## Legal and policy dependencies

Item P6: consent, notice, the cap and treatment on exit are for the adviser. **Not a legal statement.**
