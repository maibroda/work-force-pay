# Going live: what has to be true before a real client's payroll runs here

The app keeps this list for you at **Bureau → Launch Checklist** and judges what it can see for itself. This page says how to get each item done.

## 1. Settings on the server

Set these where the app runs (see `.env.example`):

| Setting | What it must be |
|---|---|
| `AUTH_SECRET` | A fresh random string of 32 or more characters. Never the example value: anyone who knows it can sign in as anybody. |
| `CRON_SECRET` | A fresh random string of 16 or more characters. With none set, every scheduled job is switched off. |
| `AUDIT_SEAL_KEY` | A fresh random string of 32 or more characters, **kept off the database server** and backed up separately. It seals the audit log so that any later change to it can be detected; without it old seals cannot be checked, and anyone holding both it and the database could rebuild the chain. Never the example value. |
| `FIELD_MASTER_KEY_V1` | Exactly 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. It unlocks every bank account number, tax ID and pension PIN the app stores from now on. Without it, saving or reading them fails. **If it is lost, those numbers are lost for good**: keep it in a secrets manager, with a second copy held offline by two people, never in the database, the repository or a backup file. Never reuse the development key. |
| `APP_URL` | The `https://` address clients will use. Invitations, reminders and password resets link to it. |
| `TRUSTED_PROXY_HOPS` or `TRUSTED_IP_HEADER` | Only if the app sits behind a proxy or CDN. Without one of them the public unsubscribe address cannot tell visitors apart and counts each by their own link. `TRUSTED_PROXY_HOPS=1` takes the address the nearest proxy saw; `TRUSTED_IP_HEADER` names the one header your proxy sets (for example `cf-connecting-ip`). Set the wrong one and a visitor can pick their own address, so check it against your host's documentation. |
| `RESEND_API_KEY` | Your Resend key. Without it emails are only written to the server log. |
| `EMAIL_FROM` | An address on a domain **you have verified with Resend**, e.g. `ThreeRoots Payroll <payroll@yourdomain.ng>`. Resend's own test address delivers only to the Resend account owner, so clients would get nothing. |

Then press **Send me a test email** on the checklist: it sends you a message with a small PDF attached, which is what payslip email depends on.

Optional: set `HELP_CENTRE=on` to switch on the Help Centre, the user manual at `/help` (a Help link then appears at the foot of the menu). It is off unless the value is exactly `on`, and it needs no database change. Every chapter is marked Draft until the founder has reviewed it.

Leave `DEMO_SIGN_IN` unset on any installation the internet can reach: it shows the demo accounts and the published demo password on the sign-in page. If a database was ever loaded with demo data using that password, change those passwords or disable the accounts, **including the ThreeRoots logins**: the password is in the public repository.

## 2. A scheduler

The app does not schedule anything itself. Something outside has to call each job once a day with `Authorization: Bearer <CRON_SECRET>`. Each call leaves a heartbeat, which is how the checklist knows it is working. Times below are UTC (Lagos is UTC+1).

| Job | Endpoint | Suggested time |
|---|---|---|
| Payroll reminders (**required**) | `/api/cron/payroll-reminders` | 06:00 on weekdays |
| HR digest | `/api/cron/hr-digest` | 06:00 daily |
| HR analytics alerts (monthly email) | `/api/cron/analytics-alerts` | 07:00 on the 2nd of each month (checks the month that has just ended, raises alerts for figures that missed their target, emails the HR administrators; safe to call more often: it only adds and mails each alert once) |
| Records retention | `/api/cron/data-retention` | 02:00 daily |
| Accrual reversals | `/api/cron/journal-reversals` | 01:00 daily |
| Recurring journals | `/api/cron/recurring-journals` | 01:30 daily |
| Audit log sealing | `/api/cron/audit-seal` | every minute (rows are sealed about a minute after they are written; a daily call also works but leaves a longer window in which a change goes unseen) |
| Audit log check | `/api/cron/audit-verify` | 03:00 daily |
| Audit chain heads emailed | `/api/cron/audit-heads` | 07:00 on Mondays. **Keep these emails**: they are the copy outside the system |

On Netlify, the timer is part of the code (`netlify/functions/job-timer.mts`). It wakes every 5 minutes on the published site and calls the jobs that are due at the times above (UTC). The four sales jobs run as follows: digest at 06:00, account health at 04:00, cases every hour, and automation at a quarter past every hour. Audit log sealing runs every 5 minutes.

It does nothing until you set these in Netlify and deploy:

- `CRON_SECRET`: the job secret.
- `JOB_TIMER`: `on`.
- `JOB_TIMER_RETENTION`: leave unset until you have decided how long to keep unsuccessful applicants' details. Records retention removes them for good; set it to `on` to let the timer run it.

Switch it on only after the site's database is backed up and up to date. Netlify stops a scheduled function after 30 seconds and a request after 60, so a job answering slowly shows as "no answer in time" in the function's log; the launch checklist shows whether it ran.

On Vercel, `vercel.json` (Vercel sends the secret itself when `CRON_SECRET` is set):

```json
{
  "crons": [
    { "path": "/api/cron/payroll-reminders", "schedule": "0 6 * * 1-5" },
    { "path": "/api/cron/hr-digest", "schedule": "0 6 * * *" },
    { "path": "/api/cron/analytics-alerts", "schedule": "0 7 2 * *" },
    { "path": "/api/cron/data-retention", "schedule": "0 2 * * *" },
    { "path": "/api/cron/journal-reversals", "schedule": "0 1 * * *" },
    { "path": "/api/cron/recurring-journals", "schedule": "30 1 * * *" },
    { "path": "/api/cron/audit-seal", "schedule": "* * * * *" },
    { "path": "/api/cron/audit-verify", "schedule": "0 3 * * *" },
    { "path": "/api/cron/audit-heads", "schedule": "0 7 * * 1" }
  ]
}
```

The sealing job runs every minute; check that your Vercel plan allows a call that often (otherwise use a server's crontab for that one job).

On any server, with `crontab -e`:

```
0 6 * * 1-5 curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/payroll-reminders
0 6 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/hr-digest
0 7 2 * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/analytics-alerts
0 2 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/data-retention
0 1 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/journal-reversals
30 1 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/recurring-journals
* * * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/audit-seal
0 3 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/audit-verify
0 7 * * 1   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/audit-heads
```

The checklist item turns green once the reminders job has run, and amber if it stops for more than four days or fails.

## 3. The starting rate tables

The PAYE bands, pension rates and employer contributions in the bureau's own tables were written from the Nigeria Tax Act 2025 schedule and the Pension Reform Act 2014. **They have not been certified.** A person from HR and a person from Finance, neither of them whoever proposed it, must check each table against the law and sign it before it counts.

1. **Bureau → Statutory Rule Library → Propose** each table in force (PAYE, pension, employer contributions), with the law it comes from.
2. HR and Finance each open the release, check the table against the Act and the tax authority's guidance, and **verify** with a note saying what they checked.
3. **Publish.** Clients that already hold the version are recorded as such; nothing changes for them.

Points the two verifiers should settle (also shown on the checklist):

- The PAYE bands: 0% to ₦800,000, then 15%, 18%, 21%, 23%, and 25% from ₦50 million.
- The "minimum wage exemption" (annual gross up to ₦840,000 pays no tax) is an older rule sitting beside the ₦800,000 zero band. Confirm it still applies. If it does not, remove it, because it excuses tax the bands would charge.
- Reliefs: pension, and rent relief of 20% of annual rent up to ₦500,000 are in the tables. Other deductions the Act may allow (NHIS contributions, life assurance premiums, interest on a home loan) are **not** modelled. Decide whether to add them.
- National Housing Fund relief (2.5% of basic) is off by default. Decide whether clients' staff contribute.
- Pension: employee 8%, employer 10%, on basic, housing and transport. Confirm no client has an agreement for more.
- Employer contributions: ITF 1% and NSITF 1% are the statutory items. The other percentages in the starting table (insurance, uniform kits, recruitment and training, leave reliever, outsourcing allowance) are costing assumptions for a security business. Remove them or set them to zero before verifying the table as a statutory one.

## 4. Bank codes

The bank list in the app (Payments → Bank codes) is a starting list. For each client, open the guide their bank publishes for uploading a payment file and check the bank's code and the file's columns (Name, Account Number, Bank Code, Amount, Payment Description). If a bank rejects the layout, a bank-specific layout is added. A bureau manager confirms it on the checklist, with a note saying which banks were checked.

## 5. A real payslip email

After the test email, email one real payslip from a locked payroll to an address you control, and open the PDF on a phone and a computer. Confirm on the checklist, noting who received it.

## 6. A backup you have restored

```
npm run db:backup
npm run db:restore-check -- backups/<the file>
```

The second command restores the dump into a scratch database and checks it. Confirm on the checklist with the file name and date. Repeat after any change of host.

**The backup alone is not enough.** It holds the sealed numbers, not the key. Restoring needs the same `FIELD_MASTER_KEY_V<n>` values too. The restore check above tests this: it opens every company's stored key, and a sample of the sealed numbers, in the restored copy, and fails if it cannot.

Run on the server, that proves the server's own key. To prove the **offline copy**, set it in the terminal first, so it is not saved in your command history (PowerShell):

```
$env:FIELD_MASTER_KEY_V1 = Read-Host "Paste the key from the offline copy"
npm run db:restore-check -- backups/<the file>
```

Then close that terminal. If more than one key version exists, set each.

The Launch Checklist shows whether the key is set, well formed and opens the company keys already stored. It cannot tell that you kept a second copy.

## 7. Staff and clients

- Every member of staff turns on two-factor (My security). It becomes compulsory on the date shown on *Bureau → Clients* (14 days after the bureau was set up, and it can only be brought forward). Tell the team before then.
- Each client's signed data-processing terms (reference and date) are recorded on the client's page.
