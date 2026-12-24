# Explain-back: a second person for below-target bureau prices

1. A proposal priced under the target margin still cannot be sent without an approval and a reason. What is new is **who** may give it.
2. The system now keeps, on each proposal, everyone who made it or changed its price or terms. Saving the same terms again adds nobody. Revising a sent offer carries the list forward.
3. At approval: if you are not on that list, you approve as before (reason of 10 characters or more). If you are on it and another active pricing owner is not, you are refused.
4. If every active pricing owner is on the list, one of them may approve with 20 characters or more, and the proposal is flagged. This is the same rule you chose for pay inputs (`src/lib/second-person.ts`).
5. The screen sends the fee you were looking at. If it has changed, or changes while you approve, nothing is approved. Editing a price still cancels the approval and the flag.
6. The database also refuses an unflagged approval by someone on the list, and a sent proposal's list and flag cannot be changed.
7. **Worked example:** Payroll & Compliance, 50 staff: fee ₦125,000, cost ₦105,000, margin ₦20,000 = 16% against a 40% target. Ada, an administrator, adds a 5% discount. Ada cannot approve it; Bola, the other administrator, can. With no Bola, Ada writes why and the proposal is flagged.
8. **What could go wrong:** an unused but active administrator account counts as "another person", so switch such accounts off. Proposals made before this remember their maker but not who edited them.
9. **Proof:** `tests/integration/proposal-price-second-person.test.ts`, and the existing `tests/integration/proposals.test.ts`, unchanged.
