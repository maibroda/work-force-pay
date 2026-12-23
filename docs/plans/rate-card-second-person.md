# A second person confirms the rate card

Status: built on branch rate-card-second-person (founder's go, 2026-12-23); not merged, not deployed; the database change has run on a private test database only.

## 1. What is wrong today
One person who owns pricing can change any figure on the rate card, including the target margin, and confirm it themselves. Proposals priced against the lowered target are then not "below target", so the second-person check on proposals never runs.

## 2. The rule
1. Whoever changed a figure since the last confirmation does not confirm the card. A different pricing owner does. This covers the cost settings, package prices and wording, and add-ons.
2. If nobody else can, they confirm with a written reason of at least 20 characters. The card is flagged "single holder" and the audit entry says so.
3. If two owners have both changed figures and there is no third, BOTH confirm, one after the other. The card counts as confirmed only after the second. A change in between starts the two confirmations again. (Decided, section 6.)
4. Only the figures that were seen are confirmed: a change after the page was opened refuses it.
5. A save that changes nothing does nothing: the confirmation stays. Today it takes the confirmation away, although the screen says only changing a figure does.
6. A card nobody has changed (the starting values) is confirmed by one owner, as now.

Worked example: Ada lowers the target margin from 40% to 10%. A 16% proposal would now pass without approval, but nothing can be sent until Bola confirms the card. Ada's own click is refused.

## 3. What changes
| File | Change |
|---|---|
| `prisma/schema.prisma`, new migration with `down.sql` | On `PricingSetting`: `changedByUserIds`, `firstConfirmedByUserId`, `confirmedSingleHolder`, and a check that a changer is not the confirmer unless flagged or second of two |
| `src/server/services/proposals.ts` | `saveSetting`, `savePackage`, `saveAddOn` record who changed; `confirmRateCard` applies the rule; `getRateCard` returns `own` and `version` |
| `src/app/actions/proposals.ts`, `src/app/(app)/crm/pricing/page.tsx` | Pass the version seen; show "a different person confirms this" or the reason box |
| Release notes, data dictionary | One entry, three columns. (`proposals.ts` is already in CODEOWNERS.) |

Uses the existing rule in `src/lib/second-person.ts` and `otherHolders`. No payroll, tax or money calculation changes.

## 4. Existing data
Confirmed cards stay confirmed. A card changed but not yet confirmed when this goes in has no record of who changed it, so any owner may confirm it that once.

## 5. Tests
`tests/integration/rate-card-second-person.test.ts`, written first.

## 6. Decision
When two owners have both changed figures and there is no third, both confirm (founder, 2026-12-23), so that each person's changes are checked by the other.
