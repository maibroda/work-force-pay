# Explain-back note: piece C1, the cap arithmetic, the recovery records and the switch (no payroll changes)

Piece C1 of `hourly-holiday-recovery-plan.md`, on the founder's "go C1" and his answers of 2026-11-23. **C1 changes NO pay.** It adds the rule that says how much of an overpayment one payroll may take, the places to record what was taken, and a company switch that is OFF. **Nothing in the pay run calls the rule or reads the switch yet: piece C2 does, and C2 is what moves money, so it needs its own "go".** Recovery must not be switched on for a production company until the legal and payroll-tax review of deductions from wages (item P6 of the review register) is recorded.

## What it does, step by step

1. **The rule (a pure calculation, whole kobo, no database).** For one payroll it takes the **smallest of three figures**: (a) what is still owed; (b) **the room under the cap**: the cap percentage (the payroll rule's 33.33%) of the payroll's **total earnings**, rounded half up to the kobo once, **less the other deductions already in that payroll**; (c) **the room that keeps net pay at zero or above**: total earnings less PAYE, pension and NHF, and less the other deductions. Neither room is ever negative. What is not taken stays owed. The answer also says which limit applied (the cap wins a tie) so the payslip and the finding can say why a cut was smaller than the balance.
2. **Where the 33.33% comes from.** It is the existing payroll-rule setting `maxDeductionPctOfGross`, measured exactly as the existing warning measures it (other deductions as a share of total earnings). Today it only warns; C2 will make it a real limit **for this recovery only**.
3. **The records (empty until C2).** A table of **recovery cuts**, at most one for each adjustment and payroll run (a database rule), so calculating a payroll again can replace its cut and never add to it; two new adjustment statuses, **recovering** and **recovered**; and a **notice date** on the adjustment (the day the person was told, shown on the payslip when filled; it blocks nothing).
4. **The switch.** A company setting, **off by default**, on the same record as the hourly pay switch but with its own who, when and why. Only a person with the settings right can change it, **always with a reason** (at least three letters), and only when hourly pay is on. A change that changes nothing is refused and not audited. Every real change is audited with the old value, the new value, the reason and who did it.
5. **The screen.** The Hourly pay page shows the switch, who changed it, when and why, and (for people with the settings right) a button that asks for a reason. It says plainly that **the switch changes no payroll yet**.

## Where each rule comes from

The founder's decision of 2026-11-21 (recover within the existing 33.33% cap, carry the remainder forward, after payroll review) and his answers of 2026-11-23 to the plan's eight questions: the cap becomes real for this recovery only, net pay never goes below zero, the switch is off by default and changed with a reason.

## Worked example (invented figures)

A payroll's total earnings are 100,000.00; PAYE, pension and NHF are 20,000.00; other deductions already in it are 5,000.00. The cap is 33.33% of 100,000.00 = **33,330.00**; the room under it is 33,330.00 - 5,000.00 = **28,330.00**. The room that keeps net pay at zero is 100,000.00 - 20,000.00 - 5,000.00 = **75,000.00**. If a person owes **4,000.00** the payroll takes all 4,000.00. If they owe **40,000.00** it takes **28,330.00** (the cap is the limit) and **11,670.00** is carried to the next payroll. On earnings of 20,000.00 with 18,000.00 of PAYE, pension and NHF, the cap would allow 6,666.00 but only **2,000.00** keeps net pay at zero, so that is all that can be taken.

## What could go wrong

- **Nothing uses this yet**, so a wrong figure here would first show in C2; the unit tests below pin the rule for that day.
- **The cap becomes a real limit only for this recovery** (C2): other deductions are not limited by it.
- **The switch says "on" but changes nothing** until C2. The screen says so. Do not rely on it as a control until then.
- **Rolling the migration back** after any recovery has been taken loses the cuts (see below).

## Which tests prove it

`tests/unit/holiday-recovery.test.ts` (10): the worked example; the cap as the limit with the rest carried forward; no room when other deductions use the cap; the net-pay limit; no room at all; half-up rounding of the cap once; a 0% and a 100% cap; nothing owed or no earnings; refusing negative or invalid figures; and a grid of 1,000+ combinations proving that what is taken plus what remains equals what is owed, taken is never negative or above any limit, and net pay after the recovery is never negative. `tests/integration/holiday-recovery-switch.test.ts` (6): off by default; switched on with a reason and the audit holding old value, new value, reason and who; the hourly pay switch untouched; reason required, hourly pay required, a no-change refused; the payroll officer and the auditor refused; one company's switch never changes another's; and the recovery-cut table's one-cut-per-adjustment-and-run rule and the new statuses.

## Migration and rollback

`20270111090000_holiday_recovery_tables`: two enum values, one nullable date column, five columns on the hourly pay setting (the switch off by default and its who, when and why), and one new table. `down.sql` drops them; **it is destructive once recovery has been used** (the cuts are lost, and recovering or recovered adjustments go back to approved), so use it only to roll the whole database back, after a backup. Round-tripped on a throwaway database with no recovery rows.

## Legal and policy dependencies

Item P6 of the review register: recovery from pay needs the adviser's view on consent, notice, the cap and treatment on exit. Nothing here is a legal statement.
