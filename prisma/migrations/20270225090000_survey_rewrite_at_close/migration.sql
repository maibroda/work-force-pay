-- Survey rewrite at close: when a closed survey's access-code rows and answers were rewritten together, so that the database's transaction numbers no longer pair a person with their answers.
-- Additive: one nullable column, no existing row changed. Empty means "not rewritten yet".
ALTER TABLE "Survey" ADD COLUMN "answersRewrittenAt" TIMESTAMP(3);
