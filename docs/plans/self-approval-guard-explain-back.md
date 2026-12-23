# Explain-back: nobody approves what they entered

1. When an item is entered, the system now keeps the account of the person who entered it, as well as their name.
2. When somebody presses Approve, it compares that account with theirs. For an older item with no account it compares the name.
3. If they are different people, the approval goes ahead as before. No amount, date or pay calculation is changed.
4. If they are the same person, it counts the other active accounts in your company that could approve. One or more: refused, and the item stays waiting.
5. None: the approver writes why (20 characters or more). The record is marked as approved by the only person who could, with the reason. The audit log keeps the mark, never the reason.
6. The rule is the one already used for sanctions (src/lib/second-person.ts); you chose the four options on 2026-12-22, including two people for accept-as-relief.
7. Worked example: Ada enters a ₦5,000 deduction. Ada presses Approve while Bola could: refused, nothing is deducted. Bola approves: ₦5,000 is deducted in that payroll. If Ada is the only approver, Ada writes a reason and the ₦5,000 is deducted with the record flagged.
8. What could go wrong: one person with two accounts can still approve their own entry. An item waiting from before under a since-changed name is not recognised. Older other earnings record no maker.
9. What could also go wrong: an account that exists but is never used counts as a second approver, so a one-person office must switch it off.
10. Proof: tests/integration/self-approval.test.ts (each kind refused for the maker and allowed for another; lone approver; database check; relief) and tests/integration/approval-inbox.test.ts (the bell).
