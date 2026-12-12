-- Reverses 20270213090000_support_access: removes the two break-glass support access tables (with the trigger and function).
-- DESTRUCTIVE ONCE USED: every support access request, authorisation and access record is LOST, and with them the evidence of who looked at which company. Nothing in pay, tax, employees,
-- payroll statuses, permissions or roles reads these tables, so no payroll figure changes. Run it only on a database being rolled back as a whole, after a backup if any grant has been used.

DROP TRIGGER "SupportAccessEvent_append_only" ON "SupportAccessEvent";
DROP FUNCTION "support_access_event_append_only"();
DROP TABLE "SupportAccessEvent";
DROP TABLE "SupportAccessGrant";
