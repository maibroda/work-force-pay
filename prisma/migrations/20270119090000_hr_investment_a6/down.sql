-- Reverses 20270119090000_hr_investment_a6. DESTRUCTIVE once used: it deletes every benefit cost line and every HR initiative (with its frozen baseline). Take a backup first if any have been entered.
-- The cost lines go first because they point at initiatives.

DROP TABLE "HrBenefitCostLine";
DROP TABLE "HrInitiative";
DROP TYPE "HrBenefitCategory";
DROP TYPE "HrInitiativeStatus";
