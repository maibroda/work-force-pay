# Plan: keep the audit-alert recipients' addresses out of the audit log

> **Correction, 2026-12-23.** The #437 guard reads the words of each audit call, so it cannot see inside a whole record passed to the log. Some entries do still write email addresses that way, including every HR policy save. See `docs/plans/audit-no-personal-values.md`.

Written 2026-12-22. Documentation only: nothing is built, no database was touched. It waits for your answers in section 5 and a "go". It follows `docs/plans/audit-no-user-email.md` (#435, built as #437), where this entry was left out and listed as waiting for your decision. You said "yes, plan it".

## 1. What is wrong (checked in the code on main, e2f598f, 2026-12-22)

Settings, "who is told when the audit log fails its integrity check, and the weekly copy of the log's chain head", can name up to 20 extra people by email address (an outside auditor, a firm's mailbox). Every change is written to the audit log as the before and after of that setting, so the log holds those addresses: `setAuditAlertRecipients` in `src/server/services/audit-seal.ts`, action `AUDIT_ALERT_RECIPIENTS_CHANGE`, old and new `extraEmails` lists plus the "tell everyone who can view the audit log" switch.

The log is append-only and sealed, so an address written there can never be cleared when the person leaves or asks to be erased. Same rule as #435: the log holds the names of what changed, not people's details.

This entry is different from the four fixed in #437 in one way that matters: **it is a security control.** The list decides who hears about tampering. Someone who removes the auditor from it could hide a later tampering, so the log must still show, clearly, that the list changed and in which direction. The fix must not make the entry vaguer than that.

What exists today, so nothing is duplicated:
- The CURRENT list is kept in the company's HR policy record (`auditAlertEmails`, `auditAlertIncludeEveryone`), where it can be edited and erased. The audit line is only the history.
- Nothing reads the addresses back out of the audit entry: no screen, report or alert. The action is on the list of security events (`login-guard.ts`), so it shows in the security view as a line, not as addresses.
- One test pins the addresses in the entry: `tests/integration/audit-alert-recipients.test.ts` ("every change is written to the audit log"). Its intent, that every change is written, stays; only its check of the addresses changes (section 3).
- The guard test from #437 lists this action as "waiting for a decision" (`KNOWN_PENDING_DECISION`). Building this plan empties that list, so the guard then covers every audit entry with no exception.

## 2. The plan

**Step 1, the entry (this build).** In `setAuditAlertRecipients`, record counts and the switch instead of addresses:
- before: how many extra addresses there were, and the switch;
- after: how many there are now, how many were added, how many were removed, and the switch;
- the names of what changed (`extraEmails`, `includeEveryone`).

Worked example. The list was empty and "tell everyone who can view the audit log" was on. You add one outside auditor and switch "everyone" off. Today the line holds the auditor's address. After the change it says: before 0 extra addresses, everyone on; after 1 extra address (1 added, 0 removed), everyone off; changed: the list and the switch. A reader sees at once that the audit log's alerts now go to one named-in-settings address and no longer to everyone, which is the fact that matters for tampering, without the address.

**Step 2, the guard.** Empty `KNOWN_PENDING_DECISION` in `tests/unit/audit-no-personal-email.test.ts` (and delete the list), so a new address in any audit entry fails the test.

**Step 3, old rows.** Unchanged from #435: lines already written keep their addresses; they can be blanked later through the existing redaction function (sealed, one organization at a time, dry run first) only if a real database holds any. I know of none.

No migration, no new permission, no screen. No change to who is told, to the alert emails, or to the settings page.

## 3. Tests (written first, each fails before the change)

- Change the existing assertion in `audit-alert-recipients.test.ts`: the entry still exists for every change, now checked for the counts and the switch, and checked to contain no address.
- A new case: a distinctive synthetic address added, then removed; neither entry contains it anywhere; the second shows 0 after and 1 removed.
- A new case: only the switch is flipped (list unchanged); the entry is still written and says so. This is the "removed from being told" case that matters.
- The guard test runs with an empty exception list and fails before the change.
- Existing tests for who is told, "never nobody" and organization separation run unchanged.
- Critical module (audit): your "go" is needed, and I write the explain-back note with the build.

## 4. A wider finding, NOT part of this plan

Reading the neighbours of this entry I found the same kind of problem for names and phone numbers, which my email guard does not look for. `src/server/services/personal-records.ts` writes a next of kin's or emergency contact's **full name and phone number**, and a guarantor's **full name**, into the audit log: `CONTACT_ADD`, `CONTACT_UPDATE`, `CONTACT_PRIMARY`, `CONTACT_REMOVE`, `GUARANTOR_ADD`, `GUARANTOR_UPDATE`, `GUARANTOR_VERIFY`, `GUARANTOR_REJECT`, `GUARANTOR_RELEASE`, `GUARANTOR_RELEASE_ON_EXIT`. These are people who are not employees, so erasing the employee never reaches them, and the log cannot be cleared. I have read only that file; I have NOT swept the rest of the code for names and phone numbers, so there may be more. It needs its own plan, built the same way (field names and ids only, plus a wider guard test).

## 5. Questions for you

1. **Counts and the switch only (step 1).** My recommendation: yes. The alternative is also storing a one-way fingerprint of each address so an auditor holding an address could confirm it was added. I recommend against: it is still a personal identifier in an unclearable log, and it needs a secret key to manage.
2. **Empty the guard's exception list (step 2).** My recommendation: yes.
3. **Old rows (step 3).** Same answer as before, leave them until a real database holds some. Say if you want it different.
4. **The wider finding (section 4).** Do you want a plan for names and phone numbers in the audit log, starting with next of kin and guarantors, including a sweep of the rest of the code? My recommendation: yes, next.
5. **Go.** The build is small and waits for your yes on 1 and 2.

## 6. Risks and what I will not do

- Risk is low: no migration, no behaviour change except what this one log line says; one function, one test changed, two added.
- The log no longer shows WHICH address was added or removed. The current list is still in settings, and the entry still shows that it changed, how, and by whom. If you need to know who an auditor was at a past date, that is a records question, not an audit-log one.
- I will not touch old audit rows, any production database or the hosted database, and I will not add a block inside the audit function.
