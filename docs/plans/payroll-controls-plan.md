# Payroll controls: approval workflow, payroll groups, reversal runs, year-to-date

Status: PLAN ONLY (2026-12-09). No code, no migration. Written because these four shape the data model and must be settled before S8.
The rules below are the founder's, signed off for planning on 2026-12-09 (quoted from the founder's message; where I add a reading, it is marked "my reading"). Where a rule does not cover something, it is a numbered question in section 6, and nothing in the plan assumes an answer unless it is marked "default proposed".

Every phase in section 5 stops for the founder's "go". Anything that changes a pay or tax calculation, or needs a migration, stops first, per CLAUDE.md.

## 1. What exists today (read from the code, not recalled)

| Area | Today | Where |
|---|---|---|
| Run statuses | `DRAFT, CALCULATED, PENDING_APPROVAL, APPROVED, LOCKED, PAID, SUPERSEDED`. A run type is `REGULAR` or `SUPPLEMENTARY`. | `prisma/schema.prisma` `RunStatus`, `RunType` |
| Who did what | The run stores who calculated (a list), who submitted, who approved, with times. **Who released payment is not stored on the run or the batch** (only `PaymentBatch.createdBy`); it is in the audit log only. | `PayrollRun`, `PaymentBatch`, `payments.ts markBatchPaid` |
| Separation | Whoever calculated or submitted a run cannot approve it (checked in `approveRun`, backed by a database trigger). **Nothing separates the releaser** (`payment.manage`) from the preparer or approver, and nothing looks at who edited employee master data. | `payroll.ts approveRun`, `payments.ts` |
| Approved is not final | `sendRunBack` takes an APPROVED (not yet LOCKED) run back to CALCULATED, which clears the approval and allows recalculation. **That is editing an approved run**, which the new rule forbids. | `payroll.ts sendRunBack` |
| "Locked" | A separate step after approval: inputs become PROCESSED and the payroll heads post to the general ledger in one transaction (the S0 finding: this is the payroll-to-accounting coupling that S3 puts behind a port). | `payroll.ts lockRun` |
| "Reconciled" | Two different things share the word. (a) The **variance reconciliation to the previous payroll**, signed off before submission (`reconciledBy`), with the variance policy (headcount 5%, employee 20%, total 10%, minimum 5,000) as a warning policy. (b) **Bank reconciliation of payment batches** (`reconcileBatch`). | `payroll-controls.ts`, `payments.ts` |
| Tiers | None. Variance produces warnings that must be explained; it does not change who approves. | `payroll-controls.ts` |
| Legal entity | **There is no legal-entity record.** The tenant (`Organization`) is the company; a bureau's client is its own Organization. Statutory identifiers sit on the Organization. | `Organization` |
| Pay frequency | **Monthly only.** `PayrollPeriod` is `(organizationId, year, month)`, unique. The proration, the PAYE annualisation and the hourly payroll all assume a month. | `PayrollPeriod` |
| Calendar | A per-client payroll calendar exists (cut-off, draft, approval, pay day, remittance day) for each month; where the work has got to is read from the payroll itself. | `payroll-calendar.ts` |
| Reversal | None. There is `SUPERSEDED`, a `SUPPLEMENTARY` run, and an `Arrears` type `PAYROLL_CORRECTION` (an adjustment paid in a later run). Nothing mirrors a run with opposite signs. | schema |
| Recovery | `Deduction` has type `RECOVERY`, `LOAN`, `SALARY_ADVANCE`; the engine has a **take-home floor** (a percentage of gross, a payroll-rule setting) that defers loan and advance recoveries and carries the rest forward in the loan book. Legal governance already gates a payroll that uses a recovery (G2). **No lookback limit and no one-third cap exist.** | `engine.ts`, `payroll.ts lockRun`, legal governance |
| Remittances | One `StatutoryRemittance` row per run, type and payee, with a status and a reference (`markRemitted`). No legal-entity key. No adjustment concept. | `payments.ts` |
| Year to date | Only a pension year-to-date helper for one purpose. No per-employee year-to-date from approved runs, nothing on the payslip, no opening balances. | `pension-summary.ts` |
| PAYE method | Non-cumulative, as the founder says: recurring pay annualised at 12 times the full-month entitlement. | `engine.ts` (to be re-confirmed before Y1, see 4.4) |
| Audit | Append-only and tamper-evident already (a rule of the product). | `audit.ts` |
| Financial year | `Organization.fiscalYearStartMonth` exists (default 1) and `FiscalYear` is the accounting year. The tax year is separate. | schema |

## 2. Principles that hold for all four

1. **Additive only.** Every migration adds tables, columns (nullable or defaulted) and enum values. Nothing is dropped or rewritten; existing runs, periods and records keep meaning exactly what they mean now (a default group, a default legal entity and the old statuses are backfilled so nothing changes behaviour until the founder turns a feature on).
2. **A named person or it did not happen.** A run is never shown as reviewed, approved, paid or reconciled without the person's name and the time beside it; the label is computed from the stored person, never from the status alone. A test fails if a status is shown without a person.
3. **Rules are settings, not code.** Thresholds, tiers, lookback months, the cap fraction, whether statutory deductions count inside the cap, the tax convention: effective-dated per client with history, who changed them, and "adviser verified on/by", and a production client's payroll is blocked while a required setting is unverified (existing rule 3).
4. **Pure functions first.** The recovery cap, the tier choice and the year-to-date total are pure functions in `src/lib`, tested without a database, then wired in.
5. **Tests first** for each piece; golden datasets unchanged and green on every run.
6. **Each piece ships OFF** (feature flag per company) until the founder turns it on, so an existing client's payroll does not change on merge.

## 3. Order and why

```
A (approval workflow) ─┬─> R (reversal runs and recoveries) ──> Y (year to date)
G (payroll groups) ────┘
```

* **A first.** Reversal runs need the status model and the separation rules already in place (a reversal "has the same controls as a normal run"), and year-to-date counts "approved runs and reversals" so it needs to know exactly what approved means.
* **G is independent of A but touches the period model**, which R and Y both read. Doing G before R and Y avoids building the reversal and year-to-date on a period model that is about to change. G is also the riskiest (it changes what a period is), so it gets its own pilot before anything depends on it.
* **R before Y**, because the year-to-date rule says a reversal nets out the original.
* **Relation to S8 (turning enforcement on):** none of these needs the enforcement switch, and S8 does not need them. They should be decided now only because of the data model; building them can happen before or after S8. My recommendation is to build **A and the status labels** before S8 (they change what the screens say) and let the rest follow.

## 4. The four designs

### 4.1 Approval workflow (A)

**Signed off:** statuses Draft → Calculated → Reviewed → Approved → Paid → Reconciled → Archived; calculation is never approval; preparer, approver and payment releaser are three different users; a user who edits employee master data cannot approve a run or release payment; the approval tier depends on how far the total differs from the previous run; a one-payroll-user tenant gets a compensating control (the owner approves with a logged reason and the system flags the gap); an approved run is locked; delegations and every status change are recorded in an audit log nobody can edit.

**Mapping onto what exists (my reading, to confirm: questions 1 to 5):**

| Signed-off status | Today | Proposal |
|---|---|---|
| Draft | `DRAFT` | unchanged |
| Calculated | `CALCULATED` | unchanged (also: an edit after calculation returns to Draft or recalculates, as now, until approval) |
| Reviewed | nothing exact; the nearest is the variance-reconciliation sign-off and `PENDING_APPROVAL` | **new status `REVIEWED`**: a named reviewer signs that the figures were checked (the existing variance explanations and reconciliation become its checklist). `PENDING_APPROVAL` stays as "submitted, waiting for the approver" so history is not reinterpreted |
| Approved | `APPROVED` | unchanged name; becomes immutable (no send-back; see question 2) |
| (Locked) | `LOCKED`, the GL posting step | stays as it is; shown as "Approved and posted". It is a technical step after approval, not a stage a person is asked about |
| Paid | `PAID` (set when the last batch is marked paid) | unchanged, plus the releaser is stored by name (new columns) |
| Reconciled | not on the run | **new `RECONCILED`**: every payment batch of the run reconciled to the bank statement, by a named person |
| Archived | nothing | **new `ARCHIVED`**: closed for the period; read-only and eligible for retention rules (question 4) |

**Data (all additive):** enum values `REVIEWED`, `RECONCILED`, `ARCHIVED` (ALTER TYPE ADD VALUE: non-destructive); on `PayrollRun`: `reviewedBy/UserId/At`, `paidBy/UserId/At`, `reconciledBy/UserId/At` (the existing `reconciledBy` is the variance sign-off; I would rename its meaning in the screens, not the column, and add `bankReconciled*`), `archivedBy/UserId/At`, `approvalTier`, `separationWaivedReason`; on `PaymentBatch`: `releasedBy/UserId/At`. New tables: `ApprovalTierRule` (per client, effective-dated, verified-by), `ApprovalDelegation` (who delegates which authority to whom, from, to, reason, revoked at), `RunStatusEvent` (append-only, made by a database trigger like `SubscriptionEvent`: every status change with who, when, from, to, reason).

**The three-person rule:** the preparer set is already stored (`preparedByUserIds`, submitter); add the reviewer (may equal neither the preparer nor the approver? question 6) and the releaser. Enforced in the service and by a database trigger like the existing maker-checker trigger, because the founder's rule 5 says separation is enforced server-side and a hidden button is not a control. A delegate acting for an approver is still held to the three-person rule.

**Master-data editors:** a user who edited pay-affecting employee master data cannot approve the run or release its payment. I need the window and the field list (question 7); the audit log already records who changed what, so the check reads it.

**Tiers:** a pure function `approvalTier(totalNet, previousTotalNet, rules)` returns the tier by the percentage difference; the rules are a per-client setting. The tiers, their percentages and who sits in each are the founder's (question 8); I will not invent them. The existing variance policy (a warning policy) stays and feeds the reviewer's checklist.

**Small tenants:** when a company has fewer distinct users than the three roles need, the run can only be approved by the owner with a logged reason; the run is flagged `separationWaivedReason`, the flag shows on the run, in the audit report and to the platform administrator, and the compensating control is switchable per company. What "owner" is and how many users trigger it: question 9.

**Immutable approved runs:** `sendRunBack` stops working on an approved run; a mistake after approval goes through a reversal (R). This is a change in behaviour for existing users, so it ships behind the company's flag and needs the founder's decision first (question 2).

**Acceptance tests:** three-person rule (each pair), master-data editor refused, tier by difference at the boundaries, the small-tenant path with and without a reason, approved run cannot be recalculated or returned, every status change appears in `RunStatusEvent` and cannot be updated or deleted, a status label never shows without a name, delegation honours the three-person rule, cross-company isolation.

### 4.2 Payroll groups (G)

**Signed off:** a group is defined by legal entity and pay frequency (monthly, fortnightly, weekly), optionally split by client site or contract; each group has its own calendar, cut-off dates and approval chain; an employee belongs to exactly one group in any period; statutory registrations, bank accounts and remittances are kept per legal entity.

**What this changes in the model (it is the biggest of the four):**

* **LegalEntity** (new): name, registrations (tax, pension, NHF, NSITF, ITF identifiers), bank accounts. Every Organization gets one default legal entity, backfilled from the identifiers it has today, so nothing moves. `StatutoryRemittance` and the payment bank accounts gain a nullable `legalEntityId` (backfilled to the default). Whether a legal entity is the same as an Organization for a bureau's client is question 10.
* **PayrollGroup** (new): legal entity, pay frequency, optional split (`NONE | SITE | CONTRACT`), calendar rule, approval chain, tier rules. Every Organization gets one default monthly group.
* **GroupMembership** (new): employee, group, from, to, with a database exclusion constraint so an employee cannot be in two groups on the same day ("exactly one group in any period" is then a database fact, not a convention).
* **PayrollPeriod:** gains `groupId` and real `startDate`/`endDate` semantics (the dates already exist); the uniqueness moves from `(organizationId, year, month)` to `(groupId, startDate)`. The old unique index stays until every period has a group, then goes in a later, separately approved step.
* **Calendar and approval chain per group:** the existing calendar service takes a group; the approval chain is the A tier and delegation rules, per group.

**Not decided by the rules (and each could change pay, so each stops for the founder):**

* **PAYE for fortnightly and weekly pay.** The founder's method annualises at 12 times the full-month entitlement. For a weekly or fortnightly employee I would need the annualisation factor (52, 26, or convert to a month) and how the monthly bands, pension and NHF bases apply. **This is a tax rule: no code until the founder or the adviser gives it** (question 11).
* **Hourly payroll** (phase 4 of the hourly work) is monthly today; many hourly workers are paid weekly (question 12).
* **Site or contract split:** an employee deployed to two sites in a period under a site-split group belongs to which group? (question 13).

**Rollout:** all groups default to monthly and one per Organization, so merging G changes nothing for any existing client. The first non-monthly group is a pilot on a synthetic company, then one real client by the founder's choice.

**Acceptance tests:** the backfill leaves every existing run, period and remittance unchanged (golden datasets); an employee cannot be put in two groups for one day (database refusal); a group's calendar and approvers are independent of another's; remittances and bank accounts follow the legal entity; cross-company isolation; the 1,000- and 3,000-employee timing tests unchanged.

### 4.3 Reversal runs (R)

**Signed off:** never edit or delete an approved or paid run; a reversal is a **new run** that mirrors the original with opposite signs, links to it, and records a reason and an approver; the corrected pay is a **separate new run** with the same controls as a normal run; a reversal does not undo a payment already made, it creates a **recovery owed by the employee**; recoveries follow Labour Act s.5: only overpayments made in the **three months before discovery** can be recovered, and total deductions in a month may not exceed **one third of that month's wages**; **both are settings per client**; the Labour Act covers "workers" only, so it may not apply to every employee; **whether statutory deductions (PAYE, pension) count inside the one-third cap is a setting, and the calculation is shown both ways**; tax and pension already remitted for a month are corrected in the **next remittance period**, and a filed return is never altered.

**Design:**

* **Run model:** `RunType` gains `REVERSAL` and `CORRECTION` (additive). `PayrollRun` gains `reversesRunId`, `correctsRunId` (links, nullable), `reversalReason`. A reversal is generated, not calculated: each `PayrollRecord` of the original is copied with every amount's sign flipped (including the `lines`), so a reversal and its original net to zero by construction, and a test proves it for the golden payroll. A reversal goes through the same A controls (three people, tier, named approver).
* **Correction:** a new run in the same period group with the right figures, created by the existing run path (a supplementary run today) and linked with `correctsRunId`; "the same controls as a normal run" is automatic because it is one.
* **Unpaid original:** if the original was never paid, the reversal cancels it and no recovery arises (my reading, question 14).
* **Paid original:** the money has gone. The reversal creates a **recovery** (new table `PayrollRecovery`: employee, amount, the reversal run, the original run and period, discovery date, status, amounts recovered so far). Collection uses the existing machinery (a `RECOVERY` deduction with instalments, the take-home floor, the loan book, the legal governance gate G2), plus the new cap below.
* **The cap (pure function `recoveryCap`):** inputs: the month's wages, the deductions already in the month, the statutory deductions, the settings. It returns the most that may be recovered this month and shows **both** results (statutory deductions inside the cap and outside it) side by side; the setting chooses which one binds. The base for "wages" is question 15.
* **Lookback:** an overpayment is recoverable only if its pay month is within the settings' lookback (default 3 months) of the discovery date; older amounts are recorded as not recoverable, with the reason, and need a human decision (waive, or other route).
* **Who the Act covers:** an employee-level `labourActWorker` flag (yes, no, not yet classified) set by HR with a reason, and a per-client switch for whether the rule applies at all. Unclassified employees default to **protected** (the cap and lookback apply) unless the founder says otherwise (question 16, default proposed).
* **Statutory corrections:** a reversal that touches PAYE or pension never edits an existing `StatutoryRemittance`. Where the remittance was marked remitted (or filed), the reversal creates a signed **adjustment line** carried to the next open remittance period. Where it was not yet remitted, the rule is question 17.
* **Ledger:** the reversal posts the opposite journal through the same posting path as the lock (with S3's port, a company without Accounting gets it in the journal export).
* **Payslips:** a reversal run does not issue a payslip by default; the correction run does (question 18).

**Acceptance tests:** reversal nets the original to zero (golden dataset); an approved or paid run cannot be edited or deleted (service and database); the reversal and the correction each need the three people; paid original makes a recovery, unpaid does not; the cap with each setting value, at the boundary, and a recovery spread over several months; the lookback boundary (the three-month edge both sides); a non-worker is not capped when the setting says so; a filed remittance is untouched and the adjustment lands in the next period; cross-company isolation.

### 4.4 Year-to-date (Y)

**Signed off:** year-to-date comes only from approved runs and reversals, never typed in; a reversal nets out the original; the tax year is January to December (Nigeria Tax Act 2025) and kept separate from the client's financial year; opening balances are allowed for clients who join mid-year, with an approver and supporting evidence; the PAYE method is non-cumulative (recurring pay annualised at 12 times the full-month entitlement) and year-to-date totals are for payslips, reports and audit, **not for calculating tax**; the tax convention is a per-client setting recorded in the methodology note.

**Design:**

* **A derived view, not stored figures:** `ytdFor(employee, taxYear, asOf)` sums the employee's records from runs in APPROVED, LOCKED, PAID, RECONCILED or ARCHIVED (and reversals), never DRAFT, CALCULATED, SUPERSEDED or in-flight runs, by head (gross, taxable pay, PAYE, employee and employer pension, NHF, NSITF, ITF, net). A reversal's negative figures net the original. A pure function over rows, so the same code serves the payslip, the reports and the audit.
* **Which year a payment belongs to** (the pay month or the pay date, which differ for a December payroll paid in January) is question 19. I will not guess; the choice is a setting recorded in the methodology note.
* **Opening balances:** new table `YtdOpeningBalance` (employee, tax year, as-of month, one figure per head, evidence document reference, who entered, who approved, status). The approver must differ from the enterer; the evidence is mandatory; once approved it is immutable (a correction is a new, approved entry that supersedes the old, never an edit). Opening balances are added to the run-derived totals and shown separately ("brought forward") so an auditor sees both.
* **Tax convention setting:** `taxConvention` per client with `NON_CUMULATIVE` as the one implemented value and the default (it is today's behaviour), recorded with who set it, when and the adviser's verification. Other values (for example a cumulative method a state authority may expect) are **not built**: they appear in the methodology note as "not supported" and cannot be selected until the founder gives the rule. This keeps the signed-off statement true: the setting exists, the note records it, and year-to-date never feeds the PAYE calculation (a test proves the PAYE of a month is identical with and without opening balances and prior runs).
* **Screens:** year-to-date columns on the payslip and a year-to-date report (per employee, per head), both labelled with the tax year and "approved runs only".
* **Before Y I re-read the PAYE code** to confirm the method really is non-cumulative as the founder states; if it differs, I stop and report.

**Acceptance tests:** only approved runs count (a Draft and a Calculated run add nothing); reversal nets out; January to December boundaries, with the financial-year setting at a different month proving the two are independent; opening balance needs a different approver and evidence and cannot be edited; PAYE for a month unchanged by year-to-date or opening balances; payslip shows the figures; cross-company isolation.

## 5. Phases (each stops for "go"; the migration ones need the founder's separate go)

| Phase | Content | Migration | Touches pay or tax? | Waits on questions |
|---|---|---|---|---|
| **A1** | Statuses `REVIEWED/RECONCILED/ARCHIVED`, stored releaser, labels with names, `RunStatusEvent` trigger | additive | no | 1, 3, 4 |
| **A2** | Three-person rule incl. releaser, master-data-editor rule, delegations | additive | no | 6, 7, 9 |
| **A3** | Approval tiers and small-tenant compensating control; approved run immutable | additive | no | 2, 8, 9 |
| **G1** | Legal entity, default group, memberships (all backfilled, behaviour unchanged) | additive | no | 10 |
| **G2** | Group calendars and approval chains; group-scoped periods (monthly only) | additive | no | 13 |
| **G3** | Fortnightly and weekly pay | additive | **yes, stops** | 11, 12 |
| **R1** | Reversal and correction runs (unpaid case), links, three-person controls, ledger reversal | additive | no (copy with opposite signs) | 14, 18 |
| **R2** | Recoveries, the cap, the lookback, the Labour Act flag, the statutory-adjustment lines | additive | **yes, stops** (legal review, as with all recoveries) | 15, 16, 17 |
| **Y1** | Year-to-date view, payslip and report, tax-convention setting and methodology note | additive | no (display only, PAYE untouched) | 19 |
| **Y2** | Opening balances with approver and evidence | additive | no | none beyond Y1 |

I do not need your "go" for this document, but each row above does.

## 6. Questions the rules do not answer (I have assumed nothing; defaults are proposals only)

1. **Statuses:** is my mapping right? In particular: "Reviewed" as a new step after Calculated (keeping `PENDING_APPROVAL` as "submitted"), "Reconciled" meaning the **bank reconciliation of the payment batches** (not the variance sign-off), and `LOCKED` kept as a technical posting step shown as "approved and posted".
2. **Approved is final:** today an approved (not yet locked) run can be sent back and recalculated. The new rule forbids editing an approved run. Do you want that send-back removed entirely (a mistake found before payment then needs a reversal and a correction), or a "withdraw approval" that voids the approval and is itself recorded and needs the approver's superior?
3. **"Reviewed":** who may review (which permission or role), and must the reviewer differ from the preparer only, or from the approver as well? (A fourth person in a small company is impossible, so this ties to question 9.)
4. **"Archived":** what makes a run archived (period close, a number of months after payment, manual)? Does it change retention?
5. **Delegation:** the longest period a delegation may run, and whether a delegate may delegate again (default proposed: a fixed maximum such as 30 days, no re-delegation).
6. **Three people:** confirm that the reviewer is not one of the three; the three are preparer, approver, releaser.
7. **Master-data editors:** which fields count (my list: bank details, pay rate or structure, status, tax and pension identifiers, department or deployment) and for what window (since the previous run was approved, or the same pay period, or ever)?
8. **Tiers:** the percentage bands and who approves each (for example, a difference up to X% by the payroll approver, up to Y% by a finance director, above that by the owner). I will not invent numbers. Is the difference measured on total net, total gross, or total employer cost?
9. **Small tenants:** how many payroll users trigger the compensating control (one? fewer than three?), and who is "the owner": a role, a named designation, or the company's Company Administrator?
10. **Legal entity:** is a legal entity the same as a company (Organization) for a bureau's client, or can one Organization hold several legal entities with their own registrations?
11. **PAYE for fortnightly and weekly pay:** the annualisation factor and how the monthly bands, pension base and NHF apply. This is a tax rule: it needs you or the adviser.
12. **Hourly payroll:** is it to move to weekly or fortnightly groups, or stay monthly?
13. **Site-split groups:** an employee at two sites in one period: which group (the site with most days, the first, the one at period start)?
14. **Reversing an unpaid run:** confirm that no recovery arises and the original simply stops counting.
15. **"That month's wages" in the one-third cap:** gross, or gross less statutory deductions, or net pay? The setting for statutory deductions is yours; the base of "wages" is not stated.
16. **Employees not classified as "workers":** default to protected (cap applies) until HR classifies them, or default to outside the Act? Who classifies, and on what evidence?
17. **Reversal touching a month whose remittance has not yet been marked remitted or filed:** may that remittance be recalculated (the return is not filed), or does every reversal go to the next period regardless?
18. **Payslips for reversals:** none for the reversal run and a normal one for the correction, or both?
19. **Which year a payment belongs to:** the payroll month, or the pay date (December payroll paid in January)?
20. **Adviser review:** please have the adviser check the lookback and cap reading of Labour Act s.5 and the statutory-deduction treatment before R2; this plan states the founder's rules, it does not verify them.

## 6A. The founder's defaults of 2026-12-09, mapped to the questions above

Planning only: nothing here is built. These are the founder's stated defaults, not rules I verified. "Answers" means the paste settles that question (or part of it); "Still open" is what it leaves.

| Founder default | Question | What it settles | Still open | What the code does today |
|---|---|---|---|---|
| Approval tiers by variance from the previous run: under 5% one approver; 5 to 15% a senior approver; over 15%, or a headcount swing over 10%, the owner plus a written reason. Starting figures, set per tenant. | 8 | The three bands (5% and 15%), the headcount-swing trigger (10%, new: my plan had only a % difference of the total), and that the figures are per-tenant settings. | What the % is measured on (total net, gross or employer cost). Which role is the "senior approver" and who is "the owner" (also question 9). | The existing variance warning is a warning only; no tiered approval. |
| Zero or negative net pay blocks approval until resolved; nothing carries forward silently. | new | A new approval gate. | Whether a deferred loan recovery (below) counts as "carrying forward silently". | The engine's take-home floor cuts loan and salary-advance recoveries and defers the cut part to the loan book, shown on the line ("deferred: take-home floor"). So a carry-forward exists today, labelled. A net of zero or less is not a blocking validation today (to confirm in A2). |
| Bank-detail changes need a second person's approval; the first payment after a change is flagged on the run. | 7 | Bank details are in the master-data list, with a second approver. | The rest of my list (pay rate or structure, status, tax and pension identifiers, department or deployment) and the window. | Bank, tax and pension changes already go through change requests (`change-requests.ts`), but by HR policy default, so a company can switch it off. No flag on the first payment. |
| Ghost-worker checks: duplicate bank accounts, duplicate NIN hashes, employees with no attendance or deployment, joiners and leavers against the last run; each flag cleared or explained. | new | A new set of run checks. | "Duplicate NIN hashes" needs a NIN hash: there is no NIN column on the employee yet (D8 field encryption is not decided). | `PayrollValidationIssue` holds run checks today; none of these four. |
| Payment file only from an approved run, control total equal to the approved net pay, every regeneration logged. | new | A rule on the bank file (critical module). | | `PaymentFileExport` records a `totalAmount` per run; whether it is checked against the approved net, and whether regeneration is logged, to be confirmed in A-phase. |
| Three-way tie-out: payslip totals, ledger totals and bank-file total agree before a run can be marked Reconciled. | 1 | **Reconciled means the three-way tie-out.** My plan assumed "bank reconciliation of the payment batches"; this replaces it. | The other parts of question 1: the "Reviewed" step after Calculated, and keeping LOCKED as "approved and posted". Remember "Reconciled" already means two things in the code; labels must say which. | A statement-matching reconciliation exists for bank lines; no three-way tie-out. |
| Arrears and retro pay go into the current open run as labelled lines showing their period; closed periods are never reopened. | 14, 17 | The correction route for a closed period, consistent with the signed-off reversal rules. | Questions 14 and 17 (reversal of an unpaid run; a remittance not yet marked filed) are not answered by this. | `Arrears` exist as input lines today. |
| Off-cycle runs have the same controls as a normal run. | (none) | Confirms the signed-off rule for supplementary runs. | | `RunType` has REGULAR and SUPPLEMENTARY. |
| An approved run cannot be unlocked; the only correction is a reversal run. | 2 | **Question 2 answered: send-back after approval is removed entirely** (not replaced by "withdraw approval"). | Existing companies that use send-back after approval lose it: the flag and a release note (phase A3). | `sendRunBack` can still return an APPROVED (not LOCKED) run today. |
| Delegation is time-boxed and logged; you cannot delegate to the person who prepared the same run. | 5 | Time-boxed, logged, and no delegation to the preparer (new detail). | The longest period and whether a delegate may delegate again. | No delegation feature. |
| Audit log append-only, with no update or delete rights at database level. | (none) | Matches the signed-off rule. | | Already enforced by a database trigger (migration `20261030100000_audit_log_append_only`). One difference: the trigger allows a deliberate redaction when a transaction sets `wfp.allow_audit_redaction`. If "no rights at all" must include that, it is a separate decision (erasure requests use it). |
| Statutory remittances scheduled per legal entity, with payment evidence recorded against each. | 10 | The direction (per legal entity). | Question 10: whether a legal entity is the same as an Organization. | `StatutoryRemittance` is per run, with no legal-entity key. |
| Salary data only for the roles that need it; the Auditor is read-only. | (none) | A review of the role matrix. | | Roles and permissions exist; a salary-access review has not been done. |

**Statutory points (one-third cap, and whether PAYE and pension count inside it).** Recorded as the founder instructed: both stay settings, both shown side by side in the calculation, and a lawyer reviews them before any large recovery. I cannot sign these off: I am not a licensed adviser, and the rules for statutory data say a setting carries an "adviser verified on / by" field that someone qualified fills in. So they stay unverified until your adviser or lawyer does. Question 15 (the base of "wages") and question 20 (the adviser's reading of Labour Act s.5; you named a lawyer for recoveries) are still open.

**Questions this paste leaves unanswered:** 3, 4, 6, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, and the open parts of 1, 5, 7, 8. Phases that depend only on answered questions: A1 (statuses and the releaser stored by name) and part of A3 (removing send-back after approval, question 2).

## 7. Risks

* **G is the highest risk:** it changes the meaning of a period. Mitigation: the default group and entity are backfilled and the old unique index stays until the new one is proven; the golden datasets and the two scale tests must be unchanged before and after.
* **A3 changes behaviour** for companies that use send-back after approval; hence the flag and question 2.
* **R2 moves money owed by employees**: legal review is mandatory (already the rule for recoveries), and the cap's wording must be the adviser's.
* **Year-to-date must never feed tax**: guarded by a test, not by convention.
* **Naming:** "Reconciled" already means two things in the code; labels on screen must say which.

## 8. Not in this plan

Cumulative PAYE; any other state-specific tax method; changing the variance warning policy; bank-file formats; the enforcement switch (S8); the user manual.
