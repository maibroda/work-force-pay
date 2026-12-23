# Explain-back: two approvals for a proposal price

1. A price below the target margin still needs a pricing owner's written approval before it can be sent.
2. An owner who neither made the proposal nor changed its price approves it alone. While such an owner exists, those who did are refused.
3. If there is no other pricing owner (a deactivated user does not count), the one owner approves with a reason of at least 20 characters, and the proposal is flagged.
4. If every other owner also set the price, two approve in turn, each with a reason. After the first it is still a draft and cannot be sent.
5. The same person cannot give both approvals. Saving the proposal withdraws the first, as it withdraws a whole approval.
6. This is the same "where do I stand" rule as confirming the rate card, now one piece of code for both.
7. The database itself refuses an approval by someone who set the price, unless it is flagged or somebody else approved first, and freezes both once sent.
8. What could go wrong: an owner could deactivate the other owner's account to become the only one. It takes the right to manage users, the approval is flagged and both acts are in the audit log.
9. Worked example: Ada prices a client at a 16% margin and Bola adds a 5% discount. Ada approves (still a draft); Bola approves; now it can be sent.
10. Proof: `tests/integration/proposal-price-two-approvals.test.ts`.
