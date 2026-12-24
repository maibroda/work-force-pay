# Explain-back: personal details are masked before an audit line is written

Part A of `docs/plans/audit-no-personal-values.md`, with the alert-recipients change of `docs/plans/audit-alert-recipients-no-addresses.md`. Founder's go: 2026-12-23. No migration, no new permission, no screen.

1. **What happens.** Every audit entry now passes through one check just before it is stored (`maskAuditValues` in `src/lib/audit-mask.ts`, called by `logAudit`). It looks at the NAME of each field, at any depth, so a whole vendor or HR policy handed to the log is covered too.
2. **What is written instead.** Account, tax and pension numbers: the last four characters (your 2026-11-19 rule). Email, phone, address, personal names, date of birth, gender and ID numbers: "(not recorded)". Lists of addresses: how many. Because the values are gone, the line also lists which personal fields changed.
3. **What is kept.** A plain `name` (usually a company or item), bank names, ids, amounts, settings, and staff users' names (your answer 4).
4. **Worked example.** A vendor is added with account 1112223334 and contact phone 08000001111. The line now reads: account `****3334`, phone "(not recorded)", contact person "(not recorded)", bank and vendor name as typed.
5. **Alert recipients.** You add one outside auditor and switch "everyone" off. The line reads: before 0 extra addresses, everyone on; after 1 (1 added, 0 removed), everyone off; changed: the list and the switch. No address.
6. **Next of kin and guarantors.** Their lines now carry the record's id, so you can still tell which guarantor was verified when an employee has two.
7. **It cannot stop work.** The check never refuses or throws; a payroll step cannot fail because of it.
8. **What could go wrong.** It works by field name: a personal value under a new, unexpected name would get through. A test holds every database column that looks personal against the list, so a new column must be decided. Typed text (reasons, notes) is not filtered.
9. **Part B.** The lines this mask could not reach are changed at source: see below.
10. **Old lines** are unchanged. They can be blanked with the existing redaction function if a real database holds any; I know of none.
11. **Proof.** `tests/unit/audit-personal-mask.test.ts`, `tests/integration/audit-no-personal-values.test.ts` and `tests/integration/audit-alert-recipients.test.ts` failed with the change removed.

## Part B: names under field names that give nothing away

Founder's go: 2026-12-23. No migration, no new permission, no screen.

1. **Payroll override and variance explanation.** The line used to copy the finding's message, which usually starts with the employee number and full name and can hold pay figures. It now holds the finding's code, category, severity, payroll run and employee id. Your typed reason is still stored.
2. **Worked example.** Before: "EMP-9 [name]: net pay moved to NGN 123,456.78". After: code of the finding, severity CRITICAL, that run, that employee, and your reason.
3. **The cost you accepted.** The findings are deleted when a payroll is recalculated, so after that the log says which kind of finding and whose, not the words or the figures.
4. **Generated letters.** The line holds the reference number and letter type, against the employee or candidate. Not who it was addressed to.
5. **Guarantors released on exit.** A list of guarantor ids, not names.
6. **Sales pipeline.** A new referral partner is recorded by its id, without its name. A change of lead owner shows user ids. (The owner is a staff user, so under your answer 4 their name could have stayed; the plan listed it for ids, and that is what is built.)
7. **What could go wrong.** A future line could copy a message or a name under a new field name; the mask would not see it. Typed text (reasons, notes) is still stored as typed.
8. **Proof.** `tests/integration/audit-ids-not-names.test.ts`, which failed with the change removed.
