-- The paid sick days a year of a NEW leave policy start at 12 instead of 5 (the founder's instruction of 2026-12-08).
-- Only the default of the column changes. No existing row is touched: a leave policy a company has already saved keeps the figure it has, so no payroll, open or past, changes.
-- AlterTable
ALTER TABLE "LeavePolicy" ALTER COLUMN "sickDaysPerYear" SET DEFAULT 12;
