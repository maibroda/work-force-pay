# A second person for below-target bureau prices: plan

Status: **built on branch bureau-price-second-person (founder's go, 2026-12-23); not merged, not deployed; the database change has run on a private test database only.**

## 1. What is wrong

A proposal priced below the target margin cannot be sent until the pricing owner approves it, with a reason. Nothing checks that the approver is not the person who set that price. A company administrator can make a proposal (or add a discount to a salesperson's), approve it and send it, alone, even when a second administrator exists.

The other price approval, sales quotes, already requires a designated approver other than the quote's maker. It is not changed.

## 2. The rule proposed

The same rule you chose on 2026-12-22 for pay inputs, using the same code (`src/lib/second-person.ts`):

- Whoever **made** the proposal, or **changed its price or terms**, does not approve it. A different pricing owner does.
- Saving the same terms again changes nobody's part in it: it neither blocks you nor frees the person who set the price.
- If **no** active pricing owner is free of the price, one who set it may approve with a written reason of at least 20 characters. The proposal is flagged "approved by the only person who could".
- A price set by sales and approved by an owner works as it does today (reason of at least 10 characters, no flag).
- A change to the price drops the approval and the flag, as it drops the approval today.
- Revising a sent offer carries forward who had set its price (added while building: otherwise a revision by somebody else would free them).

Who can approve today: the Company Administrator and the Platform Administrator of the bureau (`pricing.manage`). This does not change.

## 3. Worked example

Payroll & Compliance for 50 staff: fee ₦125,000 a month, cost ₦105,000, margin ₦20,000 ÷ ₦125,000 = 16%. The target is 40%, so it needs approval.

- Ada (administrator) adds the discount. Ada presses Approve: "A different person approves this". Bola, the second administrator, approves it.
- If Ada is the only administrator: Ada is asked why, types 20 characters or more, and the proposal shows the flag.

## 4. Changes

1. Database (needs your separate go for each database): two new columns on proposals, `pricedByUserIds` (who set the price) and `approvedSingleHolder` (the flag). One database check: a person in the first list is not the approver unless flagged. The "a sent proposal cannot change" guard also covers the two columns. Existing rows are not rewritten. `down.sql` reverses it, and refuses while any proposal carries the flag.
2. `src/server/services/proposals.ts`: record who sets the price; apply the rule at approval; flag and audit; clear on reprice.
3. `src/server/services/second-person.ts`: let the count of other approvers leave out the people who set this price.
4. Approve only the price that was seen: the screen sends the fee it showed, and the approval is refused if the fee has since changed, or if the proposal changes while it is being approved.
5. Screen `crm/proposals/[id]`: "A different person approves this", or the reason box; show the flag.
6. Docs: data dictionary, release note, explain-back note; `CODEOWNERS` for the proposals service.

Proposals already approved stay as they are.

## 5. Tests

`tests/integration/proposal-price-second-person.test.ts` (13 tests, written first). The existing proposal tests stay as they are.
