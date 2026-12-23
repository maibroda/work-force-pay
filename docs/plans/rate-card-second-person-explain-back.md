# Explain-back: who may confirm the rate card

1. Every change to a figure (cost settings, a package price or its wording, an add-on) takes the confirmation back and records who made it. Saving a form without changing anything does nothing.
2. The list of who changed starts afresh at the first change after a confirmation. Until then it only grows, so nobody is forgotten.
3. If you changed nothing, your confirmation is enough.
4. If you changed something and another pricing owner changed nothing, you are refused: they confirm. This is the second-person rule already used for pay inputs.
5. If there is no other pricing owner (a deactivated user does not count), you confirm with a reason of at least 20 characters. The card and the audit line are flagged "single holder".
6. If every other pricing owner changed figures too, two of you confirm in turn. A figure changing in between starts again.
7. Only what you saw is confirmed: a change after you opened the page refuses the click.
8. The database itself refuses a card confirmed by someone who changed it, unless it is flagged or somebody else confirmed first.
9. What could go wrong: an owner could deactivate the other owner's account to become the only one. It takes the right to manage users, the confirmation is flagged and both acts are in the audit log.
10. Worked example: Ada lowers the target margin from 40% to 10%. Ada's "Confirm" is refused. Bola confirms; only then can a proposal be sent at the new target.
11. Proof: `tests/integration/rate-card-second-person.test.ts`.
