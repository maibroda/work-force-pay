-- Bulk onboarding 3b, slice 1a (docs/plans/bulk-onboarding-3b-staff.md): ADDITIVE ONLY. One new value on the employee status type (ONBOARDING: a person the onboarding workbook has
-- brought in who is not yet active; the pay run does not pay it) and one new empty column on the pay rate proposal (the day an adjustment stops applying). No existing row of any pay,
-- tax, employee, client, site or structure record is changed: every existing employee keeps the status it has, and every existing proposal has no end date, as before.
-- The application changes that make use of both ship in the same release; nothing sets ONBOARDING until the staff-posting step of the plan is built and switched on.
ALTER TYPE "EmployeeStatus" ADD VALUE 'ONBOARDING';

ALTER TABLE "PayRateProposal" ADD COLUMN "effectiveTo" DATE;
