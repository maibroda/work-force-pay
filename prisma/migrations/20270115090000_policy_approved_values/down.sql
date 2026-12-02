-- Reverses 20270115090000_policy_approved_values: removes the approved values kept with each review.
-- DESTRUCTIVE once it has been used: every approved value recorded with a review is LOST (the reviews themselves, their outcomes, wording, amendments and evidence stay). After it, a review that approved a setting no longer opens the activation gate
-- (the code of piece G3 needs the values), so run it only on a database that is being rolled back as a whole, after a backup if any review has been recorded with values.

ALTER TABLE "PolicyReview" DROP COLUMN "approvedValues";
