# Hourly pay: a walkthrough for the founder and the legal and payroll-tax adviser

Written 2026-12-02, after the last pull request of the hourly pay follow-ups (#279) was merged. It shows, with screens and worked figures, how WorkforcePay now pays people **by the hour**: leave pay, paid sick days, paid public holidays, the client's name on the payslip, and what happens when a shift on a public holiday is approved **after** that holiday was already paid as a day not worked (a holiday adjustment, and the recovery of an overpayment).

## Please read this first

- **Everything here is invented.** The company, the five guards, the two clients and every figure were made up and run in a demonstration database that was thrown away afterwards. Every screenshot carries the demo banner. No real person, salary or account is shown.
- **These are company policies, not legal conclusions.** The values (12 paid sick days a year, leave pay of 2.5%, averaging on gross earnings, a 12-month wait, the 33.33% cap on deductions) are your approved business decisions. **Nobody has checked them against Nigerian employment, pension or tax law.** Do not describe any of them as statutory. The seven items the adviser must review are in [`docs/legal-review/hourly-payroll-policies-review.md`](../legal-review/hourly-payroll-policies-review.md): **all seven are still outstanding.**
- **Recovering an overpayment from pay is switched OFF by default** and must stay off in any production company until review item **P6** (deductions from wages) is recorded. In this walkthrough it was switched on, in the demonstration company only, to show how it works.
- Every figure below was read from the screens or the database of the demonstration run, not worked out afterwards.

## 1. The story

| | |
|---|---|
| The company | Demo Security Services Ltd (the demonstration company that comes with the software) |
| Clients and sites | **Alpha Bank**, site "Alpha Bank, Victoria Island"; **Beta Plaza**, site "Beta Plaza, Ikeja". Both in Lagos |
| Hourly rate for a security guard | **1,000.00** an hour on a weekday, 1,500.00 on a weekend, **2,000.00** on a public holiday |
| How a guard's pay is split | One salary structure, in which **Basic is 10%** of the pay (the other nine parts are Housing, Transport and so on) |
| The people | **Adaeze Obi**, **Bayo Adewale**, **Chidi Nwosu**, **Dayo Balogun** and **Emeka Eze**: all paid by the hour, all employed since 1 January 2025, so past the 12-month wait |
| Their usual pattern | Monday to Thursday, 8 hours: the first week of January 2027 is the history the averages are worked from |
| The holiday | **Monday 8 March 2027**, a Lagos public holiday. Nobody had a shift recorded that day when March was calculated |
| March | Calculated and **locked**. Each guard's usual Monday was paid as a **holiday not worked** |
| Then | The site supervisor approved shifts worked **on the holiday**, after March was locked: Adaeze worked all 8 hours; Chidi, Dayo and Emeka worked only 2 |

## 2. Where the policies are set

**Payroll rules** (Payroll, Pay setup, Payroll rules). A rule is a **version with a start date**; a new version never changes a payroll already made.

![Payroll rules](img/01-payroll-rules.png)

The columns that matter for hourly pay are to the right of the table, which scrolls sideways inside its card:

![Payroll rules, the hourly columns](img/01b-payroll-rules-hourly-columns.png)

| Setting | The new version "2027-hourly" | The older version "2026.1" (left exactly as it was) |
|---|---|---|
| **Hourly leave pay** | 2.5% **of the Basic part of the pay** | none |
| **Months averaged for sick pay and holiday pay** | 3, on **gross earnings** | 3, on **hours x weekday rate** (the first build) |

- **A new company or a new rule version starts on the approved values** (leave pay 2.5% of the Basic part, averaging on gross earnings). **A rule version made before the decision keeps what it had**, so no past or open payroll changed when these were built.
- A **contract rate** may set its own leave percentage for that contract; if it is blank the company's percentage is used.
- The **number of paid sick days a year (12 for a new company; a policy already saved keeps its figure)** and the **12-month wait** are in the **leave policy** (HR, Leave, Leave policy), not in the payroll rule.
- Every change to a rule is audited with who, when and the old and new value.

**The Hourly pay page** (Payroll, Pay setup, Hourly pay) holds the hourly rates (proposed by one person, approved by another), who is paid by the hour, and the switch for recovering overpaid holiday pay. It is shown here **before** the switch was ever turned on:

![Hourly pay page](img/02-hourly-pay-switch.png)

The "Recovery of overpaid holiday pay" box says OFF, "Never switched on", and states in plain words what turning it on does and that it must not be turned on in production before the legal review. Only a company administrator can change it, **always with a reason**, and every change is audited.

## 3. March: the payslips

### Leave pay, client names, the holiday and paid sick days

![Adaeze's March payslip](img/04-payslip-march-adaeze.png)

**Adaeze Obi, March 2027** (net pay 15,520.18):

| Line on the payslip | Worked out as | Amount |
|---|---|---|
| Weekday, 8 h at 1,000.00 | 8 x 1,000.00 | 8,000.00 |
| **Leave pay (2.5% of Basic 800.00)** | Basic is 10% of the 8,000.00 = **800.00**; 2.5% of that | **20.00** |
| **Holiday pay (2027-03-08)**, a holiday not worked | the **average daily gross earnings** of the 3 months before: January's 4 days of 8 h at 1,000.00 = 32,000.00 over 4 days | **8,000.00** |
| **Total earnings** | | **16,020.00** |
| Employee pension taken | | 499.82 |
| PAYE | | 0.00 |
| **Net pay** | 16,020.00 less 499.82 | **15,520.18** |

- **Leave pay** is a percentage of the **Basic part** of the pay for the hours worked, not of the whole pay. The line says exactly what it is: "2.5% of Basic 800.00". It is taxed and counted for pension like the hours.
- **The average** counts the gross pay of the hours worked in the three months before the day (each shift at the rate of its own kind of day). **Leave pay, sick pay and holiday pay are never part of it.** A new starter is averaged over the days they have.
- **The client's name** is on the payslip: "Client: Alpha Bank" above, and the table of hours names the site as "Client - Site". The names are **kept as they were when the payroll was made**: renaming a client later never changes a payslip already issued. Only the name is shown, **never what the client is charged**.

![Bayo's March payslip](img/05-payslip-march-bayo.png)

**Bayo Adewale, March 2027** (net pay 46,560.53) worked at **two clients**, so the payslip says "Clients: Alpha Bank; Beta Plaza" and the hours are listed for each place:

| Line | Amount |
|---|---|
| Weekday 16 h at Alpha Bank, 1,000.00 an hour | 16,000.00 |
| Leave pay at Alpha Bank, 2.5% of Basic 1,600.00 | 40.00 |
| **Sick pay (2 days)**, Tuesday 2 and Wednesday 3 March: 2 days x the average daily gross earnings of 8,000.00 | **16,000.00** |
| Holiday pay (2027-03-08), a holiday not worked | 8,000.00 |
| Weekday 8 h at Beta Plaza | 8,000.00 |
| Leave pay at Beta Plaza, 2.5% of Basic 800.00 | 20.00 |
| **Total earnings** | **48,060.00** |
| Employee pension taken | 1,499.47 |
| **Net pay** (48,060.00 less 1,499.47) | **46,560.53** |

### How the sick days came to be paid

![Leave management](img/12-leave.png)

The lower box on the Leave page is for **staff paid by the hour**. A spell of sickness needs the employee's **medical certificate** (a document in the medical category) on file, and **HR approves it, never the person who recorded it and never the employee**. Only the **dates and the certificate's reference** are kept: **never the illness**. The first **5 working days of the leave year** are paid; days beyond are not paid and a warning names them. Here HR's approved spell for Bayo shows with a **"Cancel (approved)"** button: HR can cancel an approved spell with a reason, and if days were already paid by a final payroll a **finding for Payroll** is raised (no negative pay is ever made). *Cancelling was not run in this walkthrough.*

## 4. The late holiday shifts

When a shift on a public holiday is approved **after a payroll with a final period (approved, locked, paid or closed) already paid the day as "not worked"**, the person would be paid twice for the day. The software then makes a **holiday adjustment**, one for each person and holiday (it can never be made twice). It never touches the closed payroll.

![Adjustments waiting for review](img/03-adjustments-waiting.png)

| Person | Paid as not worked | Corrected entitlement (the hours worked, at the holiday rate) | Net difference |
|---|---|---|---|
| Adaeze Obi | 8,000.00 | **16,000.00** (8 h x 2,000.00) | **+8,000.00** (owed to her) |
| Chidi Nwosu | 8,000.00 | **4,000.00** (2 h x 2,000.00) | **-4,000.00** (overpaid) |
| Dayo Balogun | 8,000.00 | 4,000.00 | -4,000.00 |
| Emeka Eze | 8,000.00 | 4,000.00 | -4,000.00 |

- Each adjustment is linked to the shift, **who approved it and when**, the original payroll run and the original line.
- A **payroll reviewer approves or rejects it: never the person who approved the shift, and never the person it is about.** A rejection needs a reason, kept on the record and never in the audit log. The decision is final.
- While an adjustment waits, or after it is approved, a **supplementary payroll does not pay the late shift** (that would pay the day again). If it is **rejected**, the supplementary payroll pays the shift in full as it always did (and an earlier warning says the day was paid as not worked and worked).
- The words under each status say what will happen to it. Adaeze's difference is **owed to her**, and at this moment **no April payroll period existed yet**, so nothing could pay it: the screen says so in red. An approved adjustment is paid by the **earliest open payroll period after the one that paid the day**; if there is none, it is flagged here and in the supplementary payroll instead of being forgotten. The three overpayments say **"Recovery is switched off: nothing is taken from pay"**, because the recovery switch (section 2) was still off. Once it is on, they say which payroll starts the recovery. The Approve and Reject buttons sit under the status.

The reviewer approved all four. After April and May had been calculated, the same screen reads:

![Adjustments after](img/06-adjustments-after.png)

### A positive difference is paid, once

![Adaeze's April payslip](img/07-payslip-april-adaeze.png)

**Adaeze, April 2027** (net pay 7,750.40): the April payroll pays the difference as one extra line, **"Holiday adjustment (2027-03-08)", 8 h, 8,000.00**, taxed and counted for pension like the hours. Pension 249.60 is taken; 8,000.00 less 249.60 is **7,750.40**. The adjustment became **APPLIED**, linked to the April run; **calculating April again never pays it twice**, and **March was not changed**. In total the holiday is paid 8,000.00 (March) + 8,000.00 (April) = 16,000.00, the same as if the shift had been approved in time.

### An overpayment is recovered, within the cap

For Chidi, Dayo and Emeka the corrected entitlement (4,000.00) is **less** than the 8,000.00 already paid: they were overpaid by **4,000.00**. With the recovery switch **on**, a regular payroll recovers it as a **"Recovery" deduction**, taking the **smallest** of:

1. what is still owed;
2. **the cap**: 33.33% of the payroll's total earnings (the payroll rule's "max deductions % of earnings"), **less the other deductions already in the payroll**;
3. what keeps **net pay at zero or above** after PAYE, pension and NHF.

What is not taken is **carried to the next payroll**. Each cut is audited, linked to the payslip, and the payslip says how much is **still owed**.

![Chidi's April payslip](img/08-payslip-april-chidi.png)

**Chidi, April 2027** (net pay 5,096.71): earnings are 8,000.00 (8 h) + 20.00 (leave pay) = **8,020.00**. The cap is 33.33% of 8,020.00 = **2,673.07**. The payslip shows the deduction "**Recovery, holiday adjustment (2027-03-08); NGN 1326.93 still owed**", 2,673.07. Net pay: 8,020.00 less pension 250.22 less recovery 2,673.07 = **5,096.71**.

![Chidi's May payslip](img/09-payslip-may-chidi.png)

**Chidi, May 2027** (net pay 6,442.85): the remaining **1,326.93** is taken (well under the cap) and the payslip no longer says anything is owed: 8,020.00 less 250.22 less 1,326.93 = **6,442.85**. In total 2,673.07 + 1,326.93 = **4,000.00** was recovered and the adjustment shows **RECOVERED** (see the screen above).

![April payroll findings](img/11-april-payroll-findings.png)

The April payroll's **findings** (warnings, not blockers) say what happened for each person, so Payroll never has to remember it:

- **Emeka and Chidi:** 2,673.07 recovered, limited by the cap on deductions; 1,326.93 still owed and carried to the next payroll.
- **Dayo had no pay in April**, so nothing could be recovered; the whole 4,000.00 is still owed.

### Giving the balance up, and a leaver

- **Waiving (Emeka).** After April took 2,673.07, a **different** approver (Folake Finance, not the reviewer and not Emeka) **waived the 1,326.93 still owed**, with a reason. The adjustment shows **WAIVED**, "1,326.93 waived by Folake Finance", with the reason on the record. **What was already taken stays taken**; May took nothing from Emeka; his late shift is still never paid again. A waiver needs the payroll approval right, **never the person who reviewed the adjustment and never the person it is about**, and a reason that is kept on the record and **never in the audit log**.
- **A leaver (Dayo).** Dayo resigned (last working day 30 April 2027). His **exit settlement** offers the balance, only while the recovery switch is on, and **never takes it by itself**:

![Settlement offer](img/10-settlement-offer.png)

  "Dayo was overpaid for 1 public holiday(s) and still owes 4,000.00 (2027-03-08). It is not taken unless it is added here, and the approver can remove it." If the preparer adds it, it becomes a manual **Recovery** line like a loan balance, the settlement's approver can keep or remove it, and when the settlement is **released** it becomes a deduction in the payroll period and the adjustment is **recovered**. If the balance changed since the line was added (a payroll recovered or waived part of it), the **release is refused** until the line is added again. *The button was not clicked in this run; it was checked in an earlier test run.*
- **The notice date.** The date the person was told about the recovery can be recorded on the adjustment; once filled, the payslip's Recovery line says "told on <date>". It blocks nothing. *Not used in this run.*

## 5. Who can do what

| Action | Who | Never |
|---|---|---|
| Switch hourly pay on, or recovery on or off | A person with the settings right (company administrator), recovery **always with a reason** | |
| Propose an hourly rate | The payroll team | |
| Approve an hourly rate | A payroll manager | The person who proposed it; the person it is for |
| Approve a sick spell | HR | The person who recorded it, the employee |
| Review a holiday adjustment (approve or reject) | A person with the payroll approval right | The person who approved the shift; the person it is about |
| Waive a balance | A person with the payroll approval right | The person who **reviewed** the adjustment; the person it is about |
| Record the date the person was told | A person with the payroll right | |
| Offer a leaver's balance to the settlement | The settlement's preparer | |
| Release a settlement into payroll | The settlement's approver | The preparer |

## 6. The audit trail

Every step above is written to the append-only audit log, with **ids and numbers only: never a reason, never a diagnosis, never a person's words**. The demonstration run produced these entries:

| Audit action | Entries | What it records |
|---|---|---|
| `PAYROLL_RULE_CHANGE` | 1 | the new rule version, who, when, old and new values |
| `HOLIDAY_RECOVERY_SWITCH` | 1 | the recovery switch, old and new value, **and the reason** (a setting, not a person's words), who |
| `HOLIDAY_ADJUSTMENT_PROPOSED` | 4 | the shift, the original run and line, paid, corrected entitlement, net difference |
| `HOLIDAY_ADJUSTMENT_APPROVED` | 4 | the figures decided on, who |
| `HOLIDAY_ADJUSTMENT_APPLIED` | 1 | Adaeze's: which run paid it, the amount |
| `HOLIDAY_RECOVERY_CUT` | 3 | each cut: run, amount, balance after (e.g. 2,673.07 then 1,326.93 still owed) |
| `HOLIDAY_RECOVERY_STATUS` | 2 | an adjustment moving from approved to recovering |
| `HOLIDAY_RECOVERY_COMPLETED` | 1 | Chidi's, once nothing was owed |
| `HOLIDAY_RECOVERY_WAIVED` | 1 | Emeka's: the amount waived and who (the reason stays on the record, not here) |

## 7. What this does not do, and what to be careful about

- **It does not confirm anything in law.** See the register: P1 sick days, P2 leave pay on the Basic part, P3 averaging on gross earnings, P4 the 12-month wait, P5 the tax and pension treatment, P6 recovery of an overpayment, P7 sickness records. All outstanding.
- **A settlement deduction is not limited by the 33.33% cap.** The cap protects ordinary payrolls; a leaver's balance goes through the settlement's own approval, like a loan. This is one for the adviser (P6).
- **Waiving is only separated from the reviewer and the person**, as decided; the person who approved the shift is not excluded.
- **A removed settlement line is not a waiver.** The balance stays owed until someone waives it.
- **A later payroll can be stale.** If April is recalculated after May was calculated, May's recovery is corrected only when May is calculated again.
- **The cap's half-up rounding** can occasionally make the old "deductions exceed 33.33%" validation warning show for a payroll exactly at the cap. It is a warning only.
- **Two readings of yours are still unconfirmed:** "next open payroll" means the **earliest open period after the one that paid the day**; and a **rejected** adjustment lets the supplementary payroll pay the shift in full.

## 8. Findings from making this walkthrough

Reading the screens of the first version of this walkthrough turned up six things. **Five were real and have been fixed** in a follow-up change (the release notes entry "five small fixes found by the hourly pay walkthrough"); **one was my mistake** and is withdrawn. The screens in this document were retaken after the fixes.

| # | What was found | Outcome |
|---|---|---|
| 1 | For an **overpayment** not yet recovered, the adjustments screen said "Paid by the April 2027 payroll" | **Fixed.** It now says "Recovery starts with the April 2027 payroll" (or "Recovery is switched off: nothing is taken from pay"), and warns when no payroll is open. A positive difference is worded as before. The wording is a small tested rule |
| 2 | The Hourly pay page said "The pay run does not use these yet" | **Fixed**, on both views of the page, and in two code comments and three schema comments that said the same |
| 3 | An applied adjustment said "Paid in a payroll on <date>", the day it was **calculated** | **Fixed.** It names the payroll that paid it ("Paid by the April 2027 payroll") |
| 4 | The payslip said "status CALCULATED" for a locked period | **Withdrawn: not a product problem.** The real lock sets the run to LOCKED. This demonstration locked March by changing the period directly, which leaves the run at CALCULATED. The "CALCULATED" you can still see in the payslip screens above comes from that shortcut |
| 5 | The April payslip listed "Alpha Bank, 08 Mar to 08 Mar, 0 days" under Work locations for an adjustment | **Fixed.** A place where nothing was worked in the month is no longer listed, and a payslip with no place to list leaves the section out (as the PDF already did). The Client line and every figure are unchanged |
| 6 | The adjustments table scrolled sideways, so the Reject button was off screen | **Fixed.** The buttons sit under the status |

## 9. How these screens were made

The screens were taken twice: first for the original version of this walkthrough, then again after the fixes of section 8 (the screens of the adjustments, the Hourly pay page and Adaeze's payslips). The same script built the demonstration company both times, so the figures did not change. A script built the demonstration company in a throwaway database (the five guards, the two clients, the March payroll, the late shifts, the reviews, April and May, the waiver and Dayo's exit). The screens were then photographed with Chrome, and **the figures in this document were read from them**, not typed from memory. The script is not part of the product and is not kept in the repository; it can be rerun on request, for example if a screen changes.

## 10. Where to read more

The plain-language explain-back notes for each piece are in [`docs/plans/`](../plans/): leave pay on the Basic part (`hourly-leave-pay-basic-explain-back.md`), averaging on gross earnings (`hourly-average-gross-explain-back.md`), the client on the payslip (`hourly-payslip-client-explain-back.md`), sick days and their correction (`hourly-sick-spell-correction-explain-back.md`), the late holiday shift (`hourly-holiday-late-shift-explain-back.md`), the adjustment pieces A, B and D, and the recovery pieces C1, C2 and C3 (`hourly-holiday-adjustment-*` and `hourly-holiday-recovery-*`). The adviser's questions are in [`docs/legal-review/hourly-payroll-policies-review.md`](../legal-review/hourly-payroll-policies-review.md).
