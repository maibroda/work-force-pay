-- The Issue step (docs/plans/payroll-issue-step.md). Approval authorises a payroll; ISSUE releases its payslips and register. Additive only: three nullable columns on PayrollRun and one CHECK.
-- PRESERVES WHAT PEOPLE CAN READ TODAY: until now a payslip was visible the moment its payroll was approved, so every payroll already approved (or later) is recorded as issued at its approval time,
-- marked as issued before the Issue step existed. That back-fill is the only data change; no other column or table is touched.
-- The rule that only an approved payroll can be issued lives in the issue service and src/lib/payroll/issue.ts (built on the shared run-status order), not in a CHECK that names statuses: a status
-- added later would otherwise be refused here without any error in the code that adds it.

ALTER TABLE "PayrollRun" ADD COLUMN "payslipsIssuedAt" TIMESTAMP(3);
ALTER TABLE "PayrollRun" ADD COLUMN "payslipsIssuedBy" TEXT;
ALTER TABLE "PayrollRun" ADD COLUMN "payslipsIssuedByUserId" TEXT;

UPDATE "PayrollRun"
SET "payslipsIssuedAt" = COALESCE("approvedAt", "createdAt"),
    "payslipsIssuedBy" = 'Issued on approval (before the Issue step existed)'
WHERE "status" IN ('APPROVED', 'LOCKED', 'PAID', 'RECONCILED', 'ARCHIVED');

-- when and by whom are always recorded together
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_issue_recorded_together_check"
  CHECK (("payslipsIssuedAt" IS NULL) = ("payslipsIssuedBy" IS NULL));
