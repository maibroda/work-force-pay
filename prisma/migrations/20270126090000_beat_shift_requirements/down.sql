-- Reverses 20270126090000_beat_shift_requirements: removes the table of what each site needs on each shift and weekday.
-- DESTRUCTIVE ONCE USED: every site requirement that has been entered is LOST (rosters then show no coverage warnings).
-- Nothing that existed before the migration is touched (it only added this table), and no pay, attendance, deployment or payroll figure ever read it.
-- Run this only on a database that is being rolled back as a whole, and after a backup if requirements have been entered.

DROP TABLE "BeatShiftRequirement";
