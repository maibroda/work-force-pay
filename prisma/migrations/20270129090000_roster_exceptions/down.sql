-- Reverses 20270129090000_roster_exceptions: removes the exceptions table, its enums, the second-shift column on roster entries and the company switch.
-- DESTRUCTIVE ONCE USED: every roster exception (the requests and who decided them) is LOST, and a roster entry's SECOND shift (a 24-hour double that was approved) is dropped, leaving the person on their first shift only. The roster entries themselves, and anything an approved swap or cover already changed, stay as they are.
-- Nothing in pay, attendance, deployments or payroll ever read any of this. Run it only on a database that is being rolled back as a whole, and after a backup if exceptions have been used.

ALTER TABLE "RosterEntry" DROP CONSTRAINT "RosterEntry_extra_shift_check";
ALTER TABLE "RosterEntry" DROP CONSTRAINT "RosterEntry_extraShiftDefinitionId_fkey";
DROP INDEX "RosterEntry_extraShiftDefinitionId_idx";
ALTER TABLE "RosterEntry" DROP COLUMN "extraShiftDefinitionId";
DROP TABLE "RosterException";
DROP TYPE "RosterExceptionStatus";
DROP TYPE "RosterExceptionKind";
ALTER TABLE "Organization" DROP COLUMN "rosterExceptionsEnabled";
