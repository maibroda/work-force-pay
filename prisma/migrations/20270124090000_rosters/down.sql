-- Reverses 20270124090000_rosters: removes the roster tables and their two types.
-- DESTRUCTIVE ONCE USED: every rotation pattern, roster and roster entry a company has entered is LOST.
-- Nothing that existed before the migration is touched (it only added these tables), and no pay, attendance, deployment or payroll figure ever read them.
-- Run this only on a database that is being rolled back as a whole, and after a backup if rosters have been entered.

DROP TABLE "RosterEntry";
DROP TABLE "Roster";
DROP TABLE "RosterRotationSlot";
DROP TABLE "RosterRotation";

DROP TYPE "RosterEntrySource";
DROP TYPE "RosterStatus";
