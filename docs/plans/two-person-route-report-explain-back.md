# Explain-back note: the two-person route in the owner's controls report (founder decision D3)

**What the code does, step by step**

1. When a company has two payroll people, the preparer may review their own payroll and the second person approves it after writing what they examined (at least 20 characters). This is already built (P1). The approval is written in the audit log with `compensatingControl: true` and the text of the examination.
2. The owner's controls report now reads those entries for the chosen period (30, 90 or 365 days), for this company only, and shows a **Two-person approvals** section: the payroll, who prepared and reviewed it, who approved it, when, and what the approver said they examined.
3. The report's "What needs the owner's attention" list gets one line for information: "N payrolls were approved on the two-person route ... a compensating control, not independent review." It is never red or amber, and never replaces another line.
4. The Excel workbook and the PDF carry the same: a summary row with the count, and one row per payroll in the Exceptions and waivers sheet, labelled "Compensating control, not independent review". The download reference changes when the content changes.

**Where each rule comes from.** Your decision D3 (2026-12-11): the exception must be explicitly identified in the governance report; the second person must examine the evidence; it is a compensating control, not three-way segregation.

**What could go wrong.** The examination is the approver's own words, shown as written. The count is complete but the on-screen list stops at 25 rows (a download carries up to 1,000). An approval made before P1 has no `compensatingControl` flag and is not listed. Nothing is back-filled.

**Worked example.** In July, Rita prepares and reviews the payroll, Ade approves it on 5 December after "Examined the register, the variance explanations and the net pay list; all agreed." The report for the last 90 days shows "1 payroll was approved on the two-person route" and a row: 2026-07 run 1, Rita, Ade, 5 Dec, and Ade's note.

**Which tests prove it.** `tests/unit/payroll-controls-report.test.ts` (the line, singular and plural, information only), `tests/integration/payroll-controls-report.test.ts` (listing, leaving out independent and sole-operator approvals, other periods and other companies, a complete count when the list is cut) and `tests/integration/payroll-controls-export.test.ts` (workbook, PDF and reference). No migration, no change to approval or pay.
