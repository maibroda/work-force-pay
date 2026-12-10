-- Reverses 20270205090000_run_status_events: removes the status-history table (with its trigger and function) and the three "released by" columns on "PaymentBatch".
-- DESTRUCTIVE ONCE USED: every status-history entry and every recorded releaser is LOST. Nothing in pay, tax, employees or run statuses reads these, so no payroll figure changes.
-- Run it only on a database being rolled back as a whole, after a backup if payroll runs have passed through approval.

DROP TRIGGER "RunStatusEvent_append_only" ON "RunStatusEvent";
DROP FUNCTION "run_status_event_append_only"();
DROP TABLE "RunStatusEvent";
ALTER TABLE "PaymentBatch" DROP COLUMN "paidBy", DROP COLUMN "paidByUserId", DROP COLUMN "paidAt";
