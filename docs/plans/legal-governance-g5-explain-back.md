# Explain-back note: legal governance piece G5, privacy hardening for the sickness data (P7)

Piece G5 of `legal-governance-plan.md`, on your choices of 2026-12-03: **log reads and refusals**, **include sickness spells in the person's own data export**, and **leave retention to the adviser**. It touches access control, the record of access and the audit log, so this note is the explain-back for it. **It changes no pay figure, no setting, and who may see sickness records: those stay exactly as they were.** The audit found the controls the register claims for P7 are real; this piece adds what was missing around them.

## What I found first (the audit, in plain words)

- **Who can read a sickness spell:** HR, the company administrator and the founder (the "leave management" right), and the person about it. A supervisor cannot (pinned by an existing test). Everything is scoped to the company.
- **What a spell holds:** the dates, the working days, the status and the **reference** of the certificate. **Never a diagnosis**: the system holds none. The certificate file itself is in the restricted document store (needs the sensitive-documents right; every opening and download is audited).
- **What was audited:** every **write** (recording, approving, rejecting, cancelling) with ids and numbers only, never the words of a rejection. **Reads were not recorded**, and **a refused attempt was not recorded anywhere**.
- **Where sickness shows up in pay:** a "Sick pay" line on the **person's own payslip**, and a "Sick pay (payroll)" column in the hourly pay reports for payroll staff. **The client portal shows only each person's totals, never their pay lines**, so sick pay does not reach clients that way. Report **downloads** were already audited (`REPORT_EXPORT`).
- **Gaps:** (1) reads of sickness records were not logged; (2) refused attempts were not logged; (3) the sick pay column was not treated as a sensitive report; (4) **the person's own data export did not include their sickness spells**; (5) **"My leave" showed an HR person the whole company's spells and certificates**, not only their own; (6) sickness has no retention rule.

## What it does, step by step

1. **Opening sickness records is now recorded.** When HR, the company administrator or the founder opens the list of spells, the list of medical certificates, or someone's balance of sick days, one entry goes in the record of access ("Who looked at sensitive details"), under their own name. **It is logged by the record, never by the person**: by a reference ("the sickness spells") and a **count**, so the log cannot reveal that a named person has a spell. This is **your own rule from governance step 2a**, applied to sickness like a welfare or disciplinary case. Opening the same thing again within ten minutes is one entry. **Reading your own is not recorded.**
2. **A refused attempt is now recorded, then refused exactly as before.** If someone who may not tries to record a spell for another person, approve or reject one, record one from a certificate, cancel a spell someone else recorded, or read another person's balance, **the attempt is kept before the refusal is raised**: what was tried, who tried it, and the spell's own reference if it is really one of this company's (otherwise just the kind of attempt). **Never the person it was about, never the dates.** Typed ids that are not this company's spells are not logged, and the answer does not say whether the spell exists. The same attempt repeated within ten minutes is one entry. The behaviour the person sees does not change.
3. **The record of access shows both.** The existing "Who looked at sensitive details" screen (for auditors and administrators) lists the openings, and has a new section, **"Refused attempts at sickness records"**, with when, who tried, what was tried, and the record's reference.
4. **The sick pay column counts as sensitive.** A report that has the "Sick pay" column is recorded when opened, as one with bank, tax or pension columns is. (Downloads of any report were already audited.)
5. **The person's own data export includes their sickness spells**, as **facts only**: the dates, the working days, the status and the certificate's reference. **Not the words HR typed** when it rejected or cancelled one. The export's "what is left out" note now says so. (That export is already requested, approved by a second person and logged.)
6. **"My leave" now shows an HR person only their own sickness**, not the company's. This was a bug: it called the same functions HR uses for the whole company. HR still reads the company's spells on the HR screens, and that is recorded.
7. **A guard over the source.** A test lists the only files allowed to touch the sickness table and the only files allowed to call the functions that read a person's sickness. A new file that starts to read sickness has to be added by a person who has looked at it, and has to go through the service that records the read.

## Where each rule comes from

Your choices of 2026-12-03; the plan (G5: audit what exists, close gaps, access-attempt logging, export exclusion tests); your governance step 2a rule (log by the record, never by the person); the register's own P7 text (restricted store, supervisors excluded, access audited, audit log holds ids and numbers only).

## Worked example (invented)

Ngozi in HR opens the list of sickness spells on Monday morning: the record of access shows "Ngozi, sickness records or certificates, 14 sickness records or certificates". **It does not say whose.** Bayo, a supervisor, pastes the address of the approve page for a spell and tries to approve it: he is **refused as before**, and the record now shows "Bayo, approving or rejecting a spell of sickness, Sickness record 4F2A91" in the new section; **it does not say who the spell was about**. Ada, who was off sick in March, asks for her data: her export now has a **Sickness** section with three rows (dates, days, status, certificate reference) and the note that HR's own words are left out. Ada is an HR officer too: her "My leave" page shows **her three spells and her own certificates, not the company's**.

## What could go wrong, and what I assumed

- **A count of "14 records" tells an auditor how much sickness HR looked at, not whose.** That is the same trade-off as for welfare cases. An auditor can still see the audit entries of the spells themselves (the existing write entries name the employee), so I have not hidden anything an auditor could not already see.
- **The log can be read by people with the audit right**, including outsourced auditors; outsourced readers are already marked in the log.
- **I did not change who can read sickness.** HR, administrators and the founder still can; supervisors still cannot. If you want a narrower group (for example HR only, not the company administrator), that is a separate decision and a separate piece.
- **The export includes the certificate's reference, not the file.** The file itself is in the person's documents, which the export already covers.
- **Retention is not built (your choice).** Sickness records have no retention rule and the employee-file anonymiser does not touch them. A period is a legal question: I have added it as an **open question under P7** in the legal review register for the adviser. Nothing is invented and nothing is deleted.
- **Not covered by a test end to end:** the new section on the "Who looked at sensitive details" page has been type-checked but not viewed in a browser (see the report), and a **screen** opening a sick pay report is not tested as a page (the registry rule that decides what is sensitive is).

## Which tests prove it

`tests/unit/sickness-privacy.test.ts` (written first): sickness is a record kind, so it is shown by a reference or a count and never by a person; its label names no person and no illness; the sick pay column is a sensitive column; and the **guard** over the source (only the listed files touch the sickness table or call the read functions; no screen reads it directly). `tests/integration/sickness-privacy.test.ts` (11 checks; written before the code, but only the unit tests were run and seen to fail first): HR opening the spells, the certificates and a balance is recorded by reference and count with **no employee id, number or name in the entry**, and a repeat within ten minutes is one entry; a person reading their own is not recorded; **"My leave" for an HR person shows only their own and records nothing**; a refused record, decision, certificate, cancellation and balance are each recorded, still refused as before, with **no person and no date in the entry**, and **nothing was changed by the attempt**; a repeated refusal is one entry; a spell that does not exist, or is another company's, is "not found" and **not** logged as a refusal, and HR approving still works; the access log shows the openings (no employee) and the refusals, and only people with the audit right can read it; the **data export** includes the person's spells as facts, not the words HR typed, not someone else's spell, and says what it leaves out; and the audit entries of a spell never hold the words of a rejection. The existing sickness, sensitive-access, record-read-log and data-request suites were run after the change.

## Migration and rollback

**None.** No table or column changed. The only new things in the database are audit entries and the new section in the data export.

## Legal and policy dependencies

None of this is legal advice. **Retention** of sickness records, and whether the people who may read them should be fewer, are for the adviser (P7). The register's P7 review is still outstanding.
