# Explain-back: bulk onboarding 3b-4a, the pre-flight before posting the guards

For the founder to confirm. Plan: `bulk-onboarding-3b4-guards-posting.md`, sections 2 and 3.

1. After the setup sheets are posted, a **second person** (not the uploader) can ask whether the guards could be posted. The answer is yes, or a list of row numbers and reasons. **It changes nothing and pays nobody.**
2. It reads the file and the company's records again, because rates and staff may have been entered by hand since the upload.
3. **One bad row stops the whole step** when: a guard has no contract rate and no personal gross; a Rotating shift has no Day, Night or Full answer; a staff number is wrong, repeated or already taken; or the NIN or bank account belongs to someone else in the company, or (bank account) is on two rows.
4. Where the rules come from: your 3b decisions (an exact duplicate of staff number, NIN or account blocks the batch) and your answers of 18 and 19 December.
5. **Worked example:** 14 guards. Row 3 carries the bank account of an existing employee, and row 15's client and grade have no rate. Result: refused, rows 3 and 15 listed, **0 guards made**. Fix both and ask again: 14 of 14 pass.
6. What could go wrong: an account that is only in a **bank change still awaiting approval** is not seen. Two people who really share one account are refused; that needs your word to change.
7. Proof: `tests/unit/bulk-onboarding-staff-preflight.test.ts` and `tests/integration/onboarding-staff-preflight.test.ts`, including that nothing is written and no name, NIN or account number is repeated.
