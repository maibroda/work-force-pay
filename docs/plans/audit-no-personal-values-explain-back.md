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
9. **Not done yet (Part B).** Payroll override and variance lines still store the issue message with the employee's name; a generated letter still stores the recipient; CRM owner and partner names, and the list of guarantors released on exit, are unchanged.
10. **Old lines** are unchanged. They can be blanked with the existing redaction function if a real database holds any; I know of none.
11. **Proof.** `tests/unit/audit-personal-mask.test.ts`, `tests/integration/audit-no-personal-values.test.ts` and `tests/integration/audit-alert-recipients.test.ts` failed with the change removed.
