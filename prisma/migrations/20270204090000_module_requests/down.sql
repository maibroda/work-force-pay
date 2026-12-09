-- Reverses 20270204090000_module_requests: removes the module-request table, its indexes, its trigger and its function.
-- DESTRUCTIVE ONCE USED: every module request and decision recorded is LOST. Nothing in pay, tax, employees or subscriptions reads this table, so no payroll figure and no module changes
-- (an approved request's module stays, because the subscription history holds it). Run it only on a database being rolled back as a whole, after a backup if requests exist.

DROP TRIGGER "ModuleRequest_no_delete" ON "ModuleRequest";
DROP FUNCTION "module_request_no_delete"();
DROP TABLE "ModuleRequest";
