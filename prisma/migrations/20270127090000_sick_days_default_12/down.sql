-- Reverses 20270127090000_sick_days_default_12: the paid sick days a year of a NEW leave policy go back to starting at 5.
-- Not destructive: only the column's default changes. Rows saved while the default was 12 keep the figure they were saved with (12 or whatever was set); nothing is rewritten.
ALTER TABLE "LeavePolicy" ALTER COLUMN "sickDaysPerYear" SET DEFAULT 5;
