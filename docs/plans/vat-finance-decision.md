# VAT is a Finance decision alone (plan 2026-12-17; built the same day, see "Answers and what was built")

## The decision (founder, 2026-12-17)
"VAT is exclusively a Finance decision." Asked how, the founder chose: **one Finance person alone** may propose and approve a VAT rate. This lifts the two-person control on that tax setting, so it is recorded here as the founder's decision, in their words, before anything is built.

## What exists today (read from the code)
- `tax.manage` (set up tax codes, propose a rate): Finance, and the company administrator (who holds every permission).
- `tax.approve` (approve or turn down a rate): the company administrator only. Finance does not hold it.
- `decideRate` (`src/server/services/tax-engine.ts`) refuses when the approver is the person who proposed ("You proposed this rate, so someone else has to approve it"). `proposeRate` and `saveTaxCode` are in the same file; the screen is Accounting, Tax codes.
- Today a VAT rate therefore needs Finance to propose and the administrator to approve, so Finance cannot finish it alone.

## Proposed change (small, no migration)
1. **Permission:** give Finance `tax.approve`; take `tax.approve` away from every other role, including the company administrator, so that approving a tax rate is Finance's alone ("exclusively").
2. **Self-approval for VAT only:** in `decideRate`, the "someone else has to approve it" refusal no longer applies when the rate belongs to a **VAT** tax code and the approver is a Finance user. It stays for every other tax code (for example withholding tax) until the founder says otherwise.
3. **Traceable, not hidden:** the rate keeps who proposed it and who approved it (already stored). The approval audit entry (`TAX_RATE_APPROVE`) gains a flag `proposerApproved: true` when one person did both, so an auditor can list them.
4. **Everything else unchanged:** effective dating, "a later approved rate blocks slotting one in before it", the reason needed to turn a rate down, the tax-code screen. The adviser-verification rule for payroll statutory settings is a separate thing and is not touched.

## Tests first (they fail without the change)
- Finance proposes and approves a VAT rate alone; the rate is then in force from its date and an invoice picks it up (VAT 7.5% on the indirect charge).
- The administrator, HR, payroll, operations, auditor and employee cannot approve a tax rate (permission refused); only Finance can.
- A withholding-tax rate proposed by one Finance person cannot be approved by the same person; a second Finance person can.
- The audit entry carries `proposerApproved: true` for a self-approved VAT rate and nothing personal; a normally approved rate has it false or absent.
- Cross-company: a Finance user cannot decide another company's rate.
- Existing tests that pin the old rule (`tax.approve` held by the administrator; "someone else has to approve") are **updated to the new decision, with the reason written beside them**, not deleted or loosened elsewhere. I will list each one in the report.
- Deliberate breaks: permission left with the administrator; self-approval allowed on withholding tax; flag not written; company scope removed.

## Security and data protection
Server-side permission on every function, as now; company scope tested. This **removes a segregation-of-duties control on one tax setting** by the founder's decision; the compensating control is the audit flag above and that approval is Finance-only. MFA for settings changes is as today (not changed here). No personal data in audit entries. No migration, no dependency, nothing applied to the dev database or production.

## Questions for the founder
1. **Scope of self-approval:** VAT only (recommended), or every tax type?
2. **The administrator:** lose the right to approve tax rates (recommended, to match "exclusively Finance"), or keep it as a second route?
3. **Effective date and adviser check:** the standard installer uses 2020-02-01 for the 7.5% VAT rate. Confirm with your tax adviser before Finance approves it; nothing here records the adviser's confirmation.

## Answers and what was built (founder, 2026-12-17)
1. **Scope of self-approval:** VAT only (my recommendation). Withholding tax stays at two people.
2. **The administrator:** keeps the right to approve tax rates as a second route. So the plan's step 1 changed: Finance is ADDED to `tax.approve`; nobody loses it. The administrator still cannot approve a rate they proposed themselves (the lifting is for Finance only).
3. **The rate:** the founder confirmed 7.5% as the VAT rate. The start date is still the installer's 2020-02-01; the app records no adviser confirmation of it.
Built: `tax.approve` added to Finance; one shared rule `mayDecideOwnRate(role, type)` (Finance and VAT only) used by `decideRate` and by the Tax codes page (which now shows Approve and Turn down on a Finance user's own VAT proposal); the approval audit entry carries `proposerApproved`. One existing assertion in `tax-engine.test.ts` ("Finance can propose but not approve") was updated to the decision, with the reason beside it. No migration. The VAT rate itself is NOT entered by this change: a Finance user does it at Accounting, Tax codes.

## Not in scope
Any change to payroll tax, statutory settings or the invoice calculation; a screen change beyond what the permission needs.
