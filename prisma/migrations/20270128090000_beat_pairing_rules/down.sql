-- Reverses 20270128090000_beat_pairing_rules: removes the table of pairing rules and its enum.
-- DESTRUCTIVE ONCE USED: every pairing rule that has been entered is LOST (rosters then show no pairing warnings).
-- Nothing that existed before the migration is touched (it only added this table and enum), and no pay, attendance, deployment or payroll figure ever read it.
-- Run this only on a database that is being rolled back as a whole, and after a backup if rules have been entered.

DROP TABLE "BeatPairingRule";
DROP TYPE "PairingAttribute";
