-- Reverses 20270211090000_reconciliation_waiver: removes the waiver, its items and the critical findings, with their guards.
-- The record of every waiver and critical finding is lost when this is run. Pre-check (rows that would be lost):
--   SELECT count(*) FROM "ReconciliationWaiver";   SELECT count(*) FROM "ReconciliationFinding";
-- No payroll changes: a waiver never changed a payroll's status.
DROP TRIGGER IF EXISTS "ReconciliationWaiverItem_guard" ON "ReconciliationWaiverItem";
DROP TRIGGER IF EXISTS "ReconciliationWaiver_guard" ON "ReconciliationWaiver";
DROP TRIGGER IF EXISTS "ReconciliationFinding_guard" ON "ReconciliationFinding";
DROP FUNCTION IF EXISTS "reconciliation_waiver_item_guard"();
DROP FUNCTION IF EXISTS "reconciliation_waiver_guard"();
DROP FUNCTION IF EXISTS "reconciliation_finding_guard"();
DROP TABLE IF EXISTS "ReconciliationWaiverItem";
DROP TABLE IF EXISTS "ReconciliationWaiver";
DROP TABLE IF EXISTS "ReconciliationFinding";
