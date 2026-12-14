# WorkforcePay redesign brief: first audit and phased plan (2026-12-14)

**Status: audit and plan only. Nothing here has been built, no migration written, nothing committed.** This answers "Prompt 1" of your ten-part brief, which itself says to audit first and present a phased plan before changing anything. It is a first pass: it checks the brief's specific claims against the code. It is NOT yet the full ten-area audit (frontend, API contracts, every permission) the brief asks for; section 6 lists what is still unchecked and how I would do it.

(This file is not part of the P6 pull request; leave it out of that commit.)

## 1. The brief's claims, checked against the code

| Claim in the brief | What the code shows | Verdict |
|---|---|---|
| "No payroll rule is configured for this payroll date" cannot be resolved | The message is raised in `payrollRuleFor` (`src/server/services/statutory.ts:162`) when the company has no `PayrollRule` row whose dates cover the payroll date. Rules are effective-dated and versioned already. A company gets rules only by (a) a bureau copying its starting rules into a client it creates (`bureau.ts:152`) or (b) a user with `settings.manage` creating one at Settings, Payroll rules (`createPayrollRule`). **Nothing creates a default rule for any other new company**, and the error carries no link to that screen. | **Real, and the cause is clear**: a missing default plus an error with no way forward. Not a bug in the date logic. |
| Contract allocation is "restricted to a fixed 70:30" | 70 is a **percentage with a default of 70**, stored per contract (`Contract.operativeSharePct`), overridable per rate (`ContractRate.operativeSharePct`) and defaulted per company in the payroll rule (`defaultOperativeSharePct`). Any percentage can be entered today. What IS fixed is the shape: always exactly two parts (operative's share, management's share), and the screens' help text says "70:30". | **Partly true.** Not hardcoded in logic, but two-way only, with 70 as the pre-filled default and 70:30 wording on four screens. |
| Allocation decides employee pay | `splitAgreedRate` (`src/lib/payroll/structure.ts:172`) takes the client's agreed rate and gives the operative a share of it, so for contract-rate staff the billing rate DOES drive pay. | **True for that pay method.** Needs a founder decision (section 4): this is existing, tested pay behaviour. |
| Client invoices cannot be generated | They can, but only **from a locked payroll run**: `generateInvoices(ctx, runId)`, and `ClientInvoice.runId` is required and unique per client. There is approval, issue, receipts, deductions, cancel, receivables summary, credit and debit note pages, and a per-contract "invoice basis" whose only selectable value today is "payroll locked" (D7 slice 3, not built, would add more). There is no invoice without a payroll run, and no manual or bulk-by-contract invoicing. | **Mostly exists; the real gap is the payroll dependency.** Not "cannot generate". |
| Supplier invoices cannot be generated | `Vendor`, `PurchaseInvoice`, `VendorPayment` and `payables.ts` exist (create, list, summary, payment, deduction, cancel). Approval workflow, attachments and supplier statements: **not yet confirmed**. | **Exists; completeness unchecked.** |
| Personnel cannot exist independently of contracts | `Employee` has a required `categoryId` (a configurable category, not a contract) and no required contract. Contract/beat assignment is a separate record. | **Not confirmed as a problem.** To test by creating an employee in a company with no contract. |
| Salary structures depend on contracts | Not yet checked. |  Unchecked. |
| Users get errors with no guidance | `BusinessError` carries **only a message string** (`_base.ts:10`): no code, no title, no cause, no link, no retry. So there is no way today to attach "go to this screen". | **True, structurally.** |
| Navigation is fragmented | `src/lib/nav.ts` has **316 links in 63 groups** (e.g. "Payroll" 23, "My HR" 23, "Attendance" 14). Several pages are guarded by tests (navigation-settings, navigation-areas, profile-nav) and by module switches and permissions. | **True.** |
| No self-service company registration | The only place a company is created in the app is `bureau.ts` (a bureau creating its client). There is no public "register your company" flow. | **True.** |
| Industry-specific (security) assumptions | Beats, supervisors and guard rostering exist as modules; test data uses "Security Guard". A full list of where "guard" is assumed in logic is not yet made. | **Unchecked.** |

## 2. Findings, classified

**Critical bugs:** none found yet. The payroll-rule error is working as designed with a missing default; it is a setup and guidance problem.

**Missing core functionality:**
1. A default payroll rule for a new company, and a guided payroll setup (templates for monthly, daily, hourly, contract, commission). Monthly and hourly pay exist; the guidance and starting templates do not.
2. An invoice that does not start from a payroll run (manual, contract-based, bulk), and invoice PDF, customer statement and ageing needs verifying (pages exist; end-to-end not yet tested by me).
3. Self-service registration.
4. A structured error with code, cause and link.
5. Contract allocation with more than two parts, fixed amounts, and direct and indirect cost components.

**Architectural limitations:** invoice tied to payroll run; allocation two-way; one role per user; `BusinessError` is message-only.

**UX:** 316 links, duplicated groups, no global search verified, no setup checklist beyond what bulk onboarding adds.

**Future:** industry templates; role-appropriate dashboards.

## 3. Where the brief collides with rules you have already set (needs your decision before anything is built)

1. **Separation of duties versus "a super user can do everything and is automatically approved"** (your message of 2026-12-13). Your decisions D1 and D5 and the whole of P1 to P6 say the opposite: nobody approves their own payroll, the platform administrator is deliberately NOT a payroll user, and a super user who prepares and approves the same payroll is exactly what the reconciliation controls were built to stop. I will not build "auto-approved" for payroll, payment or reconciliation without you confirming you want those controls removed for that role. A safer reading I can build: a super user can **see and administer everything** (settings, users, roles, support access), while payroll, payment and reconciliation steps keep their separate-person rule (with the existing sole-user exception for a one-person company). Please say which you mean.
2. **Several roles per user, editable** (same message). Today `User.role` is one value, and the permission lists, navigation, row-level checks, the payroll-control counts (who is eligible to approve or review) and 241 of the 472 test files set or check a role. This is feasible (a `UserRole` table, permissions as the union) but it is a change to access control: it needs its own plan, a migration and your "go". It also decides how the separation rules treat one person holding two roles (a person who holds both Payroll Administrator and Finance would still be one person, so still barred from approving what they prepared).
3. **One phase per session, tests first, migrations need your go** (CLAUDE.md). The brief is ten workstreams. I will take them as separate phases, each ending in your review.
4. **"Preserve existing working functionality"** and "do not change financial calculations silently": every item below is additive or behind a setting, and pay behaviour changes only where you decide.

## 4. Questions only you can answer

- **Q1.** Super user: see and administer everything but keep the separation of duties (my recommendation), or bypass approvals?
- **Q2.** Multi-role users: start the plan now (recommended before the navigation work, because navigation and dashboards depend on it)?
- **Q3.** Should the client's agreed rate keep driving contract-rate staff pay (today), or should pay be fully independent with allocation used only for profitability reporting? Today's tests and payslips rely on the first.
- **Q4.** Self-service registration: do you want companies to sign up on their own, or does a bureau or you create them? This changes security and billing and is a product decision.
- **Q5.** Which industries first for templates (security stays; driver outsourcing, cleaning, administrative)?

## 5. Proposed phases (each separate, each with your go; migrations only after backup and your go)

| Phase | What | Migration? | Size |
|---|---|---|---|
| 0 | Finish and merge payroll controls P6, then P7 and P8 (already planned) | P6: yes (applied only on your go) | in hand |
| A | **Payroll setup and the error**: a default payroll rule created for every new company, a "Payroll setup" checklist with a start-date check, and the "no rule" error turned into a message that says why and links to Settings, Payroll rules | none for the default if done in code; small if a template table is wanted | small |
| B | **Structured errors**: add `code`, `title`, `cause`, `fixPath` and `retry` to `BusinessError`, keep every existing message working, convert the 20 most common errors first, add an error log for administrators | small (error log table) | medium |
| C | **Roles**: multi-role users and a super-user definition (after Q1, Q2) | yes (`UserRole`) | large, critical module |
| D | **Contract commercial terms**: more than two allocation parts, fixed amounts, cost components, with the existing 70 migrated as one configured value, never silently altered | yes | large |
| E | **Invoice without payroll**: manual, contract-based and bulk (this is D7 slice 3 already planned), credit/debit notes and PDF verified end to end | yes (`runId` optional) | large |
| F | **Navigation and dashboards**: consolidate 316 links into six workspaces, global search, role dashboards; guard tests updated, not weakened | none | large |
| G | **Industry templates and onboarding**: category lists, templates, the guided setup (extends bulk onboarding phases 3 to 5) | small | medium |
| H | Regression and release | none | each phase |

My recommended order after P6: **A, B** (cheap, they answer your most visible complaint), then **C** if you want it, then **E**, **D**, **F**, **G**.

## 6. Not yet audited (so I make no claim about them)

Frontend component structure; the full API and server-action list; salary structure and compensation tables and their links to contracts; the approval workflows outside payroll; attendance and scheduling; the reports registry; integrations; supplier invoice approval, attachments and statements; invoice PDF; "guard" assumptions inside the payroll engine; whether an employee really can be created and paid with no contract and no beat (I would test it, not assume). I propose to complete these as the first step of each phase rather than as one very long audit.

## 7. Risks

Access-control change (C) is the riskiest: a mistake would let a person do more than intended, so it needs tests first and a mutation check like P4 to P6. Making invoices independent of payroll (E) touches financial postings; it must not alter any posted invoice. Moving 70:30 to a general allocation (D) must keep every existing contract's number identical; a before and after comparison on a copy of the dev database is the proof. Navigation (F) is wide but low risk to data.
