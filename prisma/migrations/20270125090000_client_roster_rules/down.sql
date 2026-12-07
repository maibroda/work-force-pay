-- Reverses 20270125090000_client_roster_rules: removes the table of clients' roster limits.
-- DESTRUCTIVE ONCE USED: every client's own weekly-hours and minimum-rest limits that have been entered are LOST (the warnings then use the defaults, 60 hours and 8 hours).
-- Nothing that existed before the migration is touched (it only added this table), and no pay, attendance, deployment or payroll figure ever read it.
-- Run this only on a database that is being rolled back as a whole, and after a backup if limits have been entered.

DROP TABLE "ClientRosterRule";
