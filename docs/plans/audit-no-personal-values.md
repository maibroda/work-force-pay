# Plan: keep names, contact details and account numbers out of the audit log

Written 2026-12-23 against main (1b30b7e). Documentation only: nothing is built, no database was touched. It waits for your answers in section 5 and a "go". Everything below comes from reading the code; none of it was run against data.

## 0. A correction to what I told you before

I said that after #437 a test fails if any audit entry carries an email address, and in #439 that the alert-recipients entry is the last one still storing addresses. **Both were wrong.**

The guard reads the words of each audit call. Many calls hand the log a whole record (`newValue: vendor`), so no word "email" appears, and the guard cannot see it. This time I asked the TypeScript compiler what fields each of those records holds. Entries that still write email addresses:

- **Every save of the HR policy** (`HR_POLICY_UPDATE`): the audit-alert addresses, the reminder addresses, and the data protection officer's name, email and phone, before and after. Fixing only the #439 entry would leave the same addresses being written here.
- `PAYROLL_REMINDER_SETTING_SAVE`: the extra reminder addresses.
- `ORGANIZATION_UPDATE`, `CLIENT_CREATE`, `CLIENT_UPDATE`, `VENDOR_CREATE`: the email and phone on the record.

## 1. What is written into the log today

The log is append-only and sealed: nothing written there can ever be cleared. Your rules are that it holds the NAMES of changed fields, never personal values (2026-11-19), and that bank details are masked in logs (project rule 5).

### A. Full bank account numbers (most serious)

| Action | What is stored |
|---|---|
| `VENDOR_CREATE` (`payables.ts`) | the whole vendor: full account number, account name, bank, contact person, phone, email, address |
| `BANK_ACCOUNT_CREATE` (`bank-reconciliation.ts`) | the whole company bank account, including the full account number |

**Severity: medium.** Anyone with the audit permission in the same organisation can read them, they can never be erased, and a vendor may be a private person. I found no route that shows them outside the organisation.

### B. People who are not employees

| Who | Actions | Stored |
|---|---|---|
| Next of kin and emergency contacts | `CONTACT_ADD`, `_UPDATE`, `_PRIMARY`, `_REMOVE` | full name; on update, phone too |
| Guarantors | `GUARANTOR_ADD`, `_UPDATE`, `_VERIFY`, `_REJECT`, `_RELEASE`, `_RELEASE_ON_EXIT`, `_DELETE` | full name |
| A client's contact person | `CLIENT_CREATE`, `CLIENT_UPDATE` | name, phone, email |
| A vendor's contact | `VENDOR_CREATE` | name, phone, email, address |
| Data protection officer | `HR_POLICY_UPDATE` | name, email, phone |
| Letter signatory | `LETTER_TEMPLATE_UPDATE`, `_RESET` | name |
| CRM owner and referral partner | `CRM_LEAD_UPDATE`, `CRM_PARTNER_CREATE` | name |

### C. Employees

| Action | Stored |
|---|---|
| `VALIDATION_OVERRIDE`, `PAYROLL_VARIANCE_EXPLAIN` | the payroll issue's message, which often begins with the employee number and full name, and can include pay figures |
| `LETTER_GENERATE` | the recipient's name |

Employee record changes themselves are already masked correctly (`audit-mask.ts`).

### D. Company users who did something, or had something done to them

`CLIENT_ACCESS_GRANT` and `_REVOKE`, `SUPPORT_ACCESS_*`, `TENANT_OWNER_*`, `ORGANIZATION_CREATED`, `CHANGE_REQUEST_APPROVE`, appraisal assignment and rule verification entries name staff users. This is the "who did it" record, like the name every row already carries. See question 4.

### E. Typed text

Reasons, notes, descriptions and subjects are whatever a user types, and can name anyone. Code cannot reliably filter them. Not part of this plan.

## 2. The plan

Fixing each call one by one is how these were missed. So the main fix sits in the one function every call goes through.

**Part A: a mask inside the audit write.** Before a row is written, fields that are personal by their NAME are masked, at any depth, whether the caller listed them or passed a whole record:

| Field | What is written |
|---|---|
| `accountNumber` | the last four characters, as you already chose for employees |
| email, phone, address, `fullName`, `contactPerson`, `accountName`, `dpoName`, `signatoryName`, `guarantor` | the field name is kept, the value is replaced by "(not recorded)" |
| lists of addresses (`auditAlertEmails`, `reminderExtraEmails`, `extraEmails`) | how many there are |

The entry also lists which of those fields changed, worked out before masking, so "the DPO's phone changed" is still visible. The mask **never refuses or throws**, so it cannot stop a payroll step. That is different from the runtime block I advised against in #435. A plain `name` is left alone: it is usually a company, department or item, and hiding it would make the log useless.

Worked example. You save the HR policy after changing the data protection officer's phone. Today both rows of the whole policy, with the officer's name, email and phone and every alert address, are stored. After the change: `dpoName`, `dpoEmail`, `dpoPhone` show "(not recorded)", the alert list shows "2 addresses", every setting and number is as before, and "changed: dpoPhone" is listed.

**Part B: the places a field name cannot reveal.**
- The two payroll entries: store the issue's code, category, severity, run and employee id, not its message. The issue is deleted on recalculation (`payroll.ts`), so these ids are what stays.
- `LETTER_GENERATE`: the employee id, not the recipient's name.
- CRM owner and partner, and the released-guarantor list: ids.

The alert-recipients entry is built as plan #439 says (counts, added and removed).

**Old rows.** Lines already written stay. They can be blanked through the existing redaction function, one organisation at a time, dry run first. If any real database holds vendor or bank-account entries, those come first. I know of none.

No migration, no new permission, no screen. Part A and Part B are two small pull requests, A first.

## 3. Tests (written first)

- Unit tests for the mask: each field in the table, nested records, lists, a changed value, an unchanged one, and that unusual input never throws.
- One test per group that performs the real action with distinctive synthetic values (vendor, bank account, HR policy, contact, guarantor, payroll override) and checks that none appears in the stored entry, and that the ids and changed field names do.
- The existing sealing, redaction and audit tests run unchanged.
- The #437 guard stays. Its limit (it cannot see whole records) is then written in the test itself, and the mask covers it.
- A quick search found no existing test that depends on the values being removed; CI is the real check. If one does, I will tell you before changing it.

## 4. Limits

- The mask works by field name. A personal value under a new, unexpected name would get through. Part A's list is in one place so it can be extended, and the sweep behind this plan can be repeated.
- A few calls pass values the compiler cannot describe (`auth-audit.ts`, `billing.ts`, `breaches.ts`, `payment-integrity.ts`, `posting.ts`). I read them: they carry ids, counts and settings, except breach updates, which can carry typed text.
- The five places that write rows without the shared function (system jobs and survey rewriting) do not write personal values.
- Readers lose the values. The current records still hold them; the log still says who changed what, when, and which fields.

## 5. Questions for you

1. **Mask inside the audit write (Part A)**, rather than editing each call? My recommendation: yes.
2. **Account numbers as last four**, matching your employee rule? My recommendation: yes.
3. **Payroll entries: ids and codes instead of the message (Part B)?** My recommendation: yes. The cost: after a recalculation the log no longer says in words what was overridden, only the code and the employee.
4. **Staff users' names (group D): keep?** My recommendation: keep. It is the accountability record.
5. **Go**, Part A first, with the #439 alert-recipients change in the same pull request.
