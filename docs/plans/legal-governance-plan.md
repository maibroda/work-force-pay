# Plan: Legal Compliance & Payroll Policy Governance (repository audit, gap analysis and implementation plan)

For the founder to read and answer. **Nothing here is built, and no code, migration or setting has been changed.** Written 2026-12-02 in answer to the "Legal Compliance, Payroll Governance & Statutory Policy Control" specification. Your standing rules apply: small steps, tests first, a reversible migration for each piece, an explain-back note for each critical module, **no merge without your explicit approval**, and I never fill in a legal finding, a reviewer, a date or an approval: those are for the adviser and for you.

## 1. What the specification asks for, in my words

A governance layer on top of payroll: a **register of the seven policies P1 to P7** (all starting OUTSTANDING), a **review record** for each (reviewer, firm, capacity, dates, one of four outcomes, approved wording, amendments, evidence), a **founder decision** step for conflicts, **effective-dated policy versions**, a **server-side activation gate** that stops any affected policy being switched on in a production company until its review is complete and the configuration matches what was approved, **compliance findings** inside payroll, a **dashboard and an adviser pack**, and **segregation of duties** throughout. It must not change founder-approved values, must not claim legal compliance, and must keep the demonstration company usable.

## 2. Repository audit (verified in the code on 2026-12-02)

**The stack matches the specification:** Next.js 15.5, React 19, Prisma 6.19, PostgreSQL, vitest. CI runs lint, type-check, migrations, tests, build, smoke, ledger and backup checks.

### 2.1 Where P1 to P7 are configured today

| Policy | Where it lives now | Notes |
|---|---|---|
| **P1 paid sick days** | `LeavePolicy.sickDaysPerYear`, `eligibilityMonths`; `SickSpell` (certificate = a document id, HR approval by someone other than the recorder and the employee, cancellation with a reason, finding when a paid day is later cancelled) | Everything the specification lists for P1 exists except the **governance** around the value |
| **P2 leave pay** | `PayrollRule.hourlyLeavePct`, `hourlyLeaveBasis` (BASIC for new versions, ALL_PAY for older ones); `ContractRate.hourlyLeavePct` overrides the company; blocking finding when the structure has no Basic | Effective-dated and versioned already. Only two bases exist (Basic, all pay) |
| **P3 averaging** | `PayrollRule.hourlyAverageBasis`, `hourlyAverageMonths`, the weekday, weekend and holiday switches; the calculation is stored on each line | Qualifying categories beyond hours (overtime, premiums, allowances) are **not** configurable |
| **P4 12-month wait** | `LeavePolicy.eligibilityMonths`: **one value shared** by annual leave, sick pay, holiday pay and leave pay | The specification wants a separate rule for each entitlement: a gap |
| **P5 tax and pension** | The pay engine (PAYE, pension, NHF as lines of gross); statutory rules are effective-dated data with a dual HR and Finance verification | The open question (pension and NHF on a supplementary payment as PAYE reliefs) is an **engine behaviour** that needs the tax adviser first |
| **P6 holiday shifts and recovery** | `HolidayAdjustment`, `HolidayAdjustmentRecovery`, the recovery switch on `HourlyPaySetting` (off by default, changed with a reason, audited), the cap rule, waiver, exit settlement line | Built and merged (#272, #274, #276 to #278) |
| **P7 sickness data** | Documents flagged `sensitive` need the document-sensitive permission; `DOCUMENT_VIEW` and `DOCUMENT_DOWNLOAD` are audited; supervisors see no sickness spells; audit entries hold ids and numbers only; `DataAccessRequest`, `DataBreach`, `RetentionRule`, `RetentionHold` exist | Retention rules and breach handling exist as general HR tools, not tied to sickness records |

### 2.2 Governance machinery that already exists (to reuse, not duplicate)

- **Statutory Rule Library with two signatures** (`RuleRelease`, `RuleVerification`): a rule must be signed by HR **and** Finance, with a checksum of exactly what was signed, before payroll runs for a **production client**. `enforceVerifiedRules` stops calculate, submit, approve, lock and supplementary, and writes `PAYROLL_BLOCKED_UNVERIFIED_RULES` to the audit log. **This is the model to copy** for P1 to P7.
- **What "production" means today:** a client of a bureau whose engagement is `ACTIVE`. Companies that are not bureau clients are **not** gated. `Organization.isDemo` marks a fictional company made by the seed, never set by a screen.
- **Payroll rule versions** are effective-dated, never overwritten, audited (`PAYROLL_RULE_CHANGE`) and copied to a new company by the same function that sets the approved defaults.
- **Audit log:** append-only and tamper-evident (a chained seal per row), ids and numbers only by convention and by test.
- **Payroll findings** (`PayrollValidationIssue`): severity (critical or warning), category, code, message, an override with a reason, an explanation. Critical findings already block approval.
- **Two-person rules** already enforced in code: a rule verified by two people, a holiday adjustment reviewed by someone other than the shift's approver and the person, a waiver by someone other than the reviewer and the person, sick spells approved by someone other than the recorder.
- **Role system:** `SUPER_ADMIN`, `COMPANY_ADMIN`, `HR_ADMIN`, `HR_OFFICER` (delegated, by function grants), `OPERATIONS`, `PAYROLL_ADMIN`, `FINANCE`, `AUDITOR`, `SUPERVISOR`, `EMPLOYEE`, client and sales roles. **There is no legal adviser, compliance reviewer or founder role.**
- **The seven reviews are today a markdown register** (`docs/legal-review/hourly-payroll-policies-review.md`), all OUTSTANDING.

### 2.3 What is missing (the gap)

1. **No database record of the policies or their reviews**, outcomes, evidence or founder decisions.
2. **Nothing stops a company administrator switching on** a leave pay percentage, paid sick days, gross averaging or the recovery switch in a live company today. The only protection is the screen text and the register.
3. **No link between a setting's value and what was approved.** The gate must compare the **actual configured values** with an approved configuration, so a reviewer's outcome needs a structured "approved configuration", not only wording.
4. **No adviser or compliance role**, and no permission for recording a review or a founder decision.
5. Findings have **no policy reference, assignee, recommended action or resolution status**; only an override and an explanation.
6. **No dashboard, no adviser pack export**, no change-request record for work an adviser's advice would create.
7. **P4 is not separable** per entitlement; **P2 and P3 have fewer configurable bases** than the specification lists (these should wait for an adviser's actual need).

## 3. Proposed design

### 3.1 Records (new tables; reuse where marked)

| Record | Purpose |
|---|---|
| `PayrollPolicy` | The seven definitions P1 to P7 (reference, name, category, the **settings it governs**), seeded OUTSTANDING |
| `PolicyReview` | One per policy and review: status (OUTSTANDING, APPROVED_AS_BUILT, APPROVED_WITH_AMENDMENTS, CONFLICT), reviewer, firm, capacity, dates, approved wording, required amendments, evidence links, founder decision link. Fields the engineering team must never fill in are writable **only** with the review permission |
| `PolicyApprovedConfiguration` | The **structured values** the review approved (for example leave pay 2.5% on Basic) and a checksum: what the gate compares with the configured values |
| `PolicyReviewEvidence` | Attached advice (stored apart from employee documents, same blob pattern) |
| `FounderPolicyDecision` | The founder's response to a CONFLICT, with documentation |
| `PolicyActivation` | **Every activation attempt**, successful or refused: who, what, the gate's result, the reason |
| `PolicyChangeRequest` | The engineering change request an adviser's advice may create (specification, migration, tests, explain-back) |
| Findings | **Extend `PayrollValidationIssue`** (policy reference, severity BLOCKING, WARNING, INFORMATIONAL, assignee, resolution status) rather than a second findings table |
| Reuse | `AuditLog` (compliance events), `PayrollRule` and `LeavePolicy` (the versions), `HolidayAdjustment` and `HolidayAdjustmentRecovery` (the adjustment and recovery records), the document store for sickness certificates |

### 3.2 The activation gate (the most important piece)

One server function, called **inside the same database transaction** as every change to a governed setting (leave pay percentage above zero, paid sick days above zero, the averaging basis, the eligibility months, the recovery switch, later the tax treatment flags). It checks, for a **production** company: a completed review; the reviewer and review date; a formal outcome; approved wording; amendments done; a founder decision where there is a conflict; a **new configuration version**; approval by an authorised user other than the initiator; an effective date; an audit record. It compares the **actual configured values** with the approved configuration, so an "approved with amendments" policy can only be activated with the amended values. Refusals are **recorded**. A **second check at payroll time** raises a BLOCKING finding if a production company somehow has a governed value in force without approval (defence in depth). **A material change to an approved policy re-opens its review.**

### 3.3 Roles, without a new role enum

New **permissions granted to named users** (the way delegated HR officers already work), not new enum roles, so existing role checks and tests are untouched: record a legal review; make a founder decision; approve a configuration change; view the register. A system administrator can never mark a review approved or bypass the gate (a test pins it).

## 4. Pieces, in order (each its own pull request; tests first; reversible migration; explain-back note)

| # | Piece | Changes pay? |
|---|---|---|
| **G1** | The register: the seven policies (OUTSTANDING), the review record and outcomes, evidence, the founder decision workflow, the permissions, the Compliance Overview and register screens. **No gate yet** | No |
| **G2** | The activation gate on the governed settings, the activation log, the payroll-time check, demonstration versus production | **Yes: blocks settings** |
| **G3** | Approved configurations and effective-dated version linking, no-overlap rule, change requests, adviser re-review on a material change | No |
| **G4** | Compliance findings in payroll (policy reference, assignee, resolution, BLOCKING on finalisation) | Blocks finalisation |
| **G5** | Privacy hardening for P7: audit what exists, close gaps, access-attempt logging, export exclusion tests | No |
| **G6** | Dashboard, filters, PDF and Excel reports, the **Legal Adviser Pack** (no medical data in it) | No |
| **G7** | Adviser-driven items **only after a review asks for them**: P4 per-entitlement wait, extra P2 and P3 bases, the P5 treatment flags (the default stays today's behaviour; any change in a tax figure waits for the tax adviser) | Maybe |

## 5. Conflicts and tensions I found

1. **"Production company" is not one thing today.** The existing gate covers only bureau clients with an ACTIVE engagement. Treating every non-demo company as production would also gate **the dozens of integration-test companies** and any company that is not a bureau client. I propose reusing the existing definition **plus an explicit production flag** for companies that are not bureau clients (set only by a super administrator), so demonstration and tests are unaffected.
2. **Your earlier answer on the notice to the employee** (question 4 of the recovery plan: a "notice given on" date that blocks nothing) is softer than the specification's "the employee must receive the required notice". I will **not** change it without your written decision.
3. **The specification says P1 and P6 "must be implemented"; most of it already is** (section 2.1). The new work is the governance around them, not rebuilding them.
4. **A review's wording is text; the gate needs values.** Someone authorised has to enter the structured approved configuration from the adviser's advice. I will not guess it.
5. **P5's open question cannot be answered by engineering.** The plan adds the control and the findings; it does not change PAYE or pension treatment.

## 6. Risks and dependencies

- **The adviser is the critical path.** Every gate is built to stay blocked until a review is recorded; nothing becomes "legally approved" by being built.
- **An external adviser may not have an account.** The specification allows an authorised person to enter the review with the adviser's evidence attached; the register records who entered it.
- **Blocking existing settings.** If any real company already has a governed value switched on, the gate needs a stated transition (grandfather with a BLOCKING finding until reviewed, or a hard block).
- **Size.** The specification lists twelve suggested tables and nine menu items; most of the value is G1 to G4. I will not build a table that an existing one already covers.

## 7. Questions for you (my default if you say "your choice")

1. **Where do reviews live?** Once for the whole bureau, like the statutory rule library, with each company's activation checked against it. **Default: yes, bureau-level reviews and per-company activation records.**
2. **What is a production company?** **Default: the existing definition plus an explicit production flag** (section 5, point 1).
3. **If a live company already has a governed setting on,** do I block it or flag it? **Default: flag with a BLOCKING finding for the next payroll and no automatic change.**
4. **Who may record a review and a founder decision?** **Default: new permissions you grant to named people; the founder decision only to you.**
5. **Notice before the first recovery cut:** keep it a record that blocks nothing, as you decided, or block until it is recorded? **Default: unchanged, and a company setting you can switch on if the adviser requires it.**
6. **Order:** G1 first. **Default: yes.**
7. **Menu:** start with Compliance Overview, Payroll Policy Register, Legal Review Register and the audit view, and add the rest as their pieces arrive? **Default: yes.**

## 8. What I will not do

Fill in any review, reviewer, date, outcome or approval wording; call any policy legally approved; change a founder-approved value; change PAYE, pension or NHF treatment before the tax adviser approves it; deploy anything.
