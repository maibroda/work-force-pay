# Two approvals where both pricing owners set a proposal price

Status: built on branch proposal-two-approvals (founder's go, 2026-12-23); not merged, not deployed; the database change has run on a private test database only.

## 1. What is wrong today
A below-target price is approved by someone who did not set it. Where two pricing owners have both set it (one made the proposal, the other changed the price) and there is no third, either may approve it alone with a written reason, flagged "only person who could", although the other was there to check it.

## 2. The rule (the same as the rate card)
1. An owner who set nothing approves outright. While such an owner exists, those who set the price are refused.
2. With no other pricing owner at all, the one owner approves with a reason of at least 20 characters, flagged, as now.
3. Where every other owner also set the price, TWO approve in turn, each with a reason. After the first it is still a draft and cannot be sent.
4. Saving the proposal withdraws the first approval, as it already withdraws a whole one.

Worked example: Ada makes a proposal at a 16% margin; Bola adds a 5% discount. Ada approves: still a draft. Bola approves: approved, and it can be sent.

## 3. What changes
| File | Change |
|---|---|
| New migration with `down.sql`, `prisma/schema.prisma` | `Proposal.firstApprovedByUserId`; the own-price check also allows the second of two; the sent-proposal guard freezes the new column |
| `src/server/services/proposals.ts` | `approveBelowMargin` records the first approval; `updateProposal` clears it; the screen is told "first", "second" or "waiting" |
| `src/app/actions/proposals.ts`, `src/app/(app)/crm/proposals/[id]/page.tsx` | Messages and wording for the three new states |
| Release notes, data dictionary | One entry, one column |

The "where does this person stand" logic is shared with the rate card, not written twice. No payroll, tax or money calculation changes.

## 4. Existing data
Approved and sent proposals are not rewritten and stay as they are, including any already flagged.

## 5. Tests
`tests/integration/proposal-price-two-approvals.test.ts`, written first.

One earlier test asserted the old behaviour ("either may approve, flagged" in `proposal-price-second-person.test.ts`). It was removed with the founder's agreement; the new tests show two owners are still not stuck.
