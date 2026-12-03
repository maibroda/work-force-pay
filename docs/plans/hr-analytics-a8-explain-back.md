# Explain-back note: HR analytics piece A8, a limit on report downloads and speed at 3,000 employees

Piece A8 of `hr-analytics-plan.md`, on your choices of 2026-12-03 (10 downloads in 5 minutes like the CRM; an index only if the benchmark shows a slow query; a benchmark of 3,000 employees). **It changes no pay figure, no record and no database table, and it grants no new access.** It touches access control (the download route) and makes the analytics pages quicker.

## What it does, step by step

1. **The download limit.** Every report download (`/api/reports/[type]`) first checks who you are, whether your role needs two-factor sign-in and has it, whether your company has the module, whether your role may have that report, and whether the report exists. Only then does it count the download against **your** allowance: 10 in any 5 minutes. The eleventh is refused with "Too many requests" and the number of seconds to wait, and nothing is written to the audit log for it.
2. **Why the order matters.** If the limit were looked at first, a person who may not have a report could tell from the refusal that it exists, and could use up someone's allowance. A refused call (no right, no two-factor, unknown report, not signed in) is not counted at all.
3. **One allowance for every report and format.** A payroll register, a bank schedule, a PDF scorecard and a CSV all draw on the same ten. It is per person, not per company, so one person using theirs does not stop a colleague.
4. **The benchmark.** `npm run bench:analytics` refuses to run unless the database name contains "bench" or "scratch", builds a company of 3,000 employees with six months of attendance for every person every day, and times each analytics page.
5. **The speed-up.** The Productivity page counted the work register by site, day *and* status (67,000 groups for six months) and then added them up in code. The database now returns one row per site and day with the four counts (35,000 rows), and the month totals and post coverage are worked out from those. The scorecard, alerts check, card downloads and HR investment initiatives ask for two months instead of six, because they never show the trend.

## Where each rule comes from

The 10-in-5-minutes limit is your choice (the same as the CRM exports, `exportLimiter`); it has its own bucket, so CRM exports and report downloads do not use each other's allowance. The 3-second target is rule 12 of CLAUDE.md. The attendance rules (present, late, absent, leave counted; off and suspended not; a site-day counts for coverage only if someone was present, late or absent) are unchanged from A5.

## Worked example (invented; it is the test's data)

Site A on 5 October has three register rows: present, present, late. The old query returned two rows (present 2, late 1); the new one returns one row: present 2, late 1, absent 0, leave 0. Coverage counts 3 present against approved strength 3. A site-day with only leave, off and suspended rows has present + late + absent = 0, so it is not a day of attendance, exactly as before.

## What could go wrong, and what I assumed

- **The limit lives in server memory.** It resets when the server restarts, and if you later run several servers each counts on its own, so the real ceiling would be 10 per server. This is how the CRM export limit already works. A shared store (the database) would fix it; I did not build it.
- **A person behind a shared sign-in** shares one allowance. That is the intent.
- **The raw SQL.** The new register query is written by hand rather than through the usual data layer. It is parameterised and filtered on the caller's company (`organizationId`) like every other read; the existing cross-company test for the Productivity report still passes.
- **Speed figures are from a laptop**, not your host.

## Which tests prove it

`tests/integration/report-download-limit.test.ts` (ten served, the eleventh refused with a wait time and recorded only ten times; every report and format counted together; per person; refused calls not counted; not-signed-in not counted). `tests/integration/productivity.test.ts` (all 25 earlier tests unchanged and green, plus one showing that two months of trend and six months give the same cards, previous month and targets).
