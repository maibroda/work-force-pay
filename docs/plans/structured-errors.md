# Structured errors (Phase B of the platform redesign audit)

Source: `docs/plans/platform-redesign-audit-2026-12-14.md`, row B. The founder said "go ahead with phase B" on 2026-12-15 (no migration in this slice).

## Problem
`BusinessError` carried only a message string. A person who hit "No payroll rule is configured for this payroll date." had no cause, no next step and no link to the screen that fixes it, and asked support.

## What this slice does (NO migration)
1. `src/lib/problem.ts` (pure): `Problem = { code, title, cause, nextStep, fixPath, fixLabel, retry }`, a classifier for the commonest wordings, and four fixed problems (permission, bad input, duplicate, unexpected fault).
2. `BusinessError(message, problem?)`: the message is unchanged, so every existing caller and test is unchanged. `ActionResult.problem` carries it to the screen.
3. `act()` (src/app/actions/_run.ts) returns the problem: the one the error was thrown with, else what its wording stands for, else none (plain text, as before). Whether an action may run is untouched.
4. Hand-written problems with a fix link: the four "no rule covers this payroll date" errors (to Statutory rules, Payroll rules, Employer cost rules) and the "payroll cannot start" refusal (to the first rule book that is not in place).
5. The screen: `ProblemNotice` shows title, message, why, what to do and a link. Used by the toast, the generic form (SmartForm), the action button and the inline select. Other components still show the plain message.

## Decisions made without asking (assumptions)
- The audit's "convert the 20 most common errors" is done as 12 wording classes (which cover about 40 percent of the 2,362 literal messages in the code) plus 4 fixed and 5 hand-written problems. Converting 2,500 throw sites one by one would touch 257 files for no extra benefit.
- A message longer than 110 characters is left alone: it already names figures, dates or consequences, and a generic cause would only dilute it.
- A problem never claims to know about another company's data (a "not found" says it may have been removed or you may not have access).

## NOT in this slice (needs your go)
- **Error log for administrators.** The audit asks for a log table. That is a migration (new table, reversible, non-destructive) and needs a "go" plus a backup first. Suggested: `ErrorLog(organizationId, userId, code, message, path, createdAt)`, no personal values, read by administrators only, 90-day retention.
- Converting the other client components that show `res.error` (about 25 files) to pass the problem on.
- A fix link on the long tail of specific messages.

## Tests
`tests/unit/problem.test.ts` (wording to code, completeness, no overclaiming, explicit beats wording, a long message is left alone), `tests/unit/problem-notice.test.ts` (what is rendered), `tests/integration/action-problems.test.ts` (what `act` returns for each kind of failure; permission refusal still refuses and runs nothing; an unexpected fault reveals nothing), `tests/integration/rule-problems.test.ts` (the fix links, and that each link points at a real page).
