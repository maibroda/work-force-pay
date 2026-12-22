# Explain-back: rewriting a survey's records when it closes

For the founder to confirm. Your decision of 2026-12-22: wording "confidential" now, rewrite at close next.

1. When someone answers, their invitation code is marked used and their answers are saved **in one step**. The database stamps everything saved in one step with the same number, so someone with direct database access could match the two. The application never shows or allows this.
2. Once a survey has closed, all its codes and answers are taken out and put back **in one step**. Every row then has the same stamp, so there is nothing to match.
3. Nothing they say changes: the same scores, comments, hidden comments, invited and answered counts. It happens once, and the audit log records counts only.
4. It runs on the Close button. For a survey that closes by its date, it runs from the daily retention job and when results are first opened.
5. It **waits while survey answers are under a legal hold**, because breaking the trace cannot be undone. Please ask your lawyer whether a hold should cover it.
6. **Worked example:** 6 guards invited, 6 answer on different days. Before closing, each used code carries the same stamp as exactly one answer. After closing, all 6 codes, 6 responses and 12 answers carry one stamp.
7. What it cannot do: while a survey is open the match is possible, and backups or database logs made before the rewrite keep it. So the screens must not say "anonymous".
8. Proof: `tests/integration/survey-rewrite.test.ts`.
