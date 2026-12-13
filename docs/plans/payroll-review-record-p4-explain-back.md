# Explain-back note: the payroll review record, piece P4 (one migration, NOT applied to the development database)

Requirement 4c of `docs/plans/payroll-controls-phase2-plan.md`: a documented review (reviewer, time, outcome, comments, the findings still open).

**What the code does, step by step**

1. When a reviewer reviews a calculated payroll, the system writes one **review record** in the same step as the review: who, when, **PASSED**, the reviewer's note (up to 2000 characters; optional, **but required whenever findings are still open**: see step 2), whether the preparer reviewed their own payroll (small company), and the findings that were still open at that moment. If the note is too long nothing happens at all.
2. **A note is required when findings are open (founder decision, 2026-12-13).** If one or more findings are neither resolved nor overridden at the moment of review, the reviewer must write why they remain open and what actions or risks are outstanding; otherwise the review is refused and nothing is changed. With nothing open the note stays optional. This is a validation rule only: the note never resolves, closes or overrides a finding, and each finding keeps its own status and audit trail.
3. The findings are recorded as **ids, categories, severities and codes only**, never the finding's wording or the employee it was about, so a person can be erased without touching the record.
4. When a reviewer takes their review back (Withdraw review), a **RETURNED** record is written with the reason. The earlier PASSED record stays: history is added to, never rewritten.
5. The record is **evidence**: the database itself refuses to change or delete a record, whoever is connected.
6. **Approval needs the record of the current review**, where the company has payroll review switched on: the latest record must be a PASSED by the person the payroll says reviewed it. The sole-operator exception, which stands in for the review, is not asked for one. A company that does not require review sees no change.
7. The run page shows the records under "Review record", and its Review button asks for the note when findings are open.

**Where each rule comes from.** Requirement 4c (2026-12-11) and the plan's P4 line: "required before approval when review is on". Passed or returned follows the plan. The conditional note is your decision of 2026-12-13.

**What could go wrong.** (a) A payroll reviewed **before this migration has no record** and cannot be approved until its review is withdrawn, redone and the payroll submitted again. Nothing is back-filled, because a record made now for a review done earlier would be false evidence. Check for payrolls sitting in Reviewed or Pending approval before this goes to a live company. (b) The note is free text from the reviewer.

**Worked example.** Ade reviews the July payroll with two warnings still open. Without a note the system refuses: "2 findings are still open at review. Write a note saying why they remain open and what actions or risks are outstanding." Ade writes "Both stay open: payroll officer to confirm the two salaries by Friday." A record is written: Passed, Ade, 5 Dec 10:12, the note, two findings (ids and codes). The two findings stay open, unchanged. Rita submits it; Bola approves. Had the payroll been reviewed last month, before records existed, Bola would be told: "This payroll has no review record... review it again".

**Which tests prove it.** `tests/unit/payroll-review-record.test.ts` (outcomes, note rules, what is recorded about findings) and `tests/integration/payroll-review-record.test.ts` (17 tests: the record is written with the review, the findings are ids only, self-review is flagged, withdrawal writes RETURNED and keeps history, approval is refused without the current record or with a mismatched or returned one, no change where review is not required, the database refuses update and delete and bad values, isolation between companies). I also switched off the approval check by hand and confirmed two of these tests then fail.

**Questions for you.** None open. The two-person route (D3) still asks the approver for a written examination; that is unchanged. The demonstration company's seed review now carries a note, because its payroll has warnings open.
