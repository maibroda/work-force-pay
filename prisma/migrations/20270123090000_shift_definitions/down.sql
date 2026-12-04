-- Reverses 20270123090000_shift_definitions: removes the shift definitions table.
-- DESTRUCTIVE ONCE USED: every shift definition a company has entered is LOST.
-- Nothing that existed before the migration is touched (it only added this table), and no pay figure ever read it.
-- Run this only on a database that is being rolled back as a whole, and after a backup if shifts have been entered.

DROP TABLE "ShiftDefinition";
