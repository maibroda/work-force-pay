# Explain-back note: legal governance piece G1, the register of the seven payroll policies

Piece G1 of `legal-governance-plan.md`, on the founder's choice of 2026-12-02 ("start with legal governance, piece G1"; the production definition, who records a review and the analytics branch view were chosen at the same time). **G1 records and displays. It changes no pay, it does not stop any setting being switched on (that is piece G2, the activation gate), and nothing it holds makes a policy legally approved.** It touches access control (new permissions and a grant table), so this note is the explain-back for that.

## What it does, step by step

1. **The register.** The seven policies P1 to P7 of the legal review register (paid sick days, leave pay, gross-earnings averaging, the 12-month wait, PAYE, pension and NHF treatment, late holiday shifts and recovery, sickness data) are kept in the database, each with a name, a category, what it governs and a plain summary written as **company policy, not a legal conclusion**. They are made the first time anyone opens the register, and making them twice adds nothing.
2. **Every policy starts OUTSTANDING.** The first record of each is the one the software makes: **no reviewer, no dates, no outcome, no wording**. The software never writes a reviewer, a date, an outcome or any wording of its own.
3. **Whose register.** A bureau's client uses the **bureau's** register (the same pattern as the statutory rule library); any other company has its own. Another company's register is never visible.
4. **A review is a new record, never an edit.** Someone **the founder has granted the right** records the adviser's review from the adviser's written advice: the outcome (approved as built, approved with amendments or conflict), the reviewer's name, firm and capacity, the dates submitted and reviewed (not in the future, reviewed on or after submitted), the approved wording (for an approving outcome), the amendments (for approved with amendments, and the findings for a conflict), and **at least one piece of evidence** (a title and a reference). **OUTSTANDING can never be recorded.** A policy's status is its **latest** record; the earlier ones stay as the history.
5. **Who may record.** No role carries the right, **not even the company administrator or the founder** without a grant. The founder grants it to a **named, active user** of the company that owns the register, with a reason and an optional last day; it can be revoked, and an ended or revoked grant counts for nothing. Only the founder can grant or revoke (the permission is kept away from the company administrator).
6. **A conflict goes to the founder.** When the latest review is a CONFLICT, only the founder can record a decision: **amend the policy** or **accept a documented difference**, in words, with the supporting documentation. Once only; never on an older review. **A decision is not an approval**: the policy stays in conflict until a later review says otherwise.
7. **What is set up today** is shown beside each policy (the sick days, the leave pay percentage and basis, the averaging, the wait, the recovery switch and the cap) **for information only**. The tests prove that changing a setting never changes a review.
8. **Who sees it.** The founder and company administrator, payroll, finance, HR and the auditor can see the register; an employee cannot. A demonstration company already shows the demonstration banner on every page; keeping a demonstration record from authorising a real company is part of the activation gate (G2), because a file that mentions the demo flag needs your approval first (`tests/unit/demo-flag-writes.test.ts`).
9. **The screens.** One sidebar entry, "Compliance", with tabs (the way your consolidated menu works): the **overview**, the **payroll policy register** (with a page for each policy: its history, the forms for a review and for the founder's decision) and **who may record a review**.
10. **Audit.** Every grant, revocation, review and founder decision is written to the audit log with **ids, the policy, the outcome and the dates only**: never the advice, the wording, the amendments, the evidence, the reviewer's firm or the founder's words.

## Where each rule comes from

The specification of 2026-12-02 (four formal outcomes only; OUTSTANDING at the start; nothing prepopulated; engineers cannot enter legal findings; the founder decides conflicts; segregation) and your answers: reviews are recorded by named people you grant, the founder's decision is yours only.

## Worked example (invented)

The adviser's letter of 1 December says the 12-month wait is not lawful for paid sick days. Someone you have granted the right opens P4 and records: **Conflict**, reviewer "A. Adviser, Example Advisers LLP, employment law adviser", submitted 30 November, reviewed 1 December, findings "remove the wait for sick days", evidence "Advice letter, ref EX-1". P4 now shows **CONFLICT** in red, with the earlier OUTSTANDING record below it. You record your decision, "Amend the policy: remove the wait for paid sick days", with the reference of your minute. P4 **still shows CONFLICT**, with your decision under the advice. When the adviser later confirms the amended policy, someone records a new review, **Approved with amendments**, and P4 shows that.

## What could go wrong

- **It does not enforce anything yet.** A company administrator can still switch on a leave pay percentage today. The overview says so in plain words; the gate is G2.
- **Evidence is a reference, not a file** (one piece for each record in the form; the database holds several). Attaching the file comes later.
- **A grant is only as good as the person.** The founder grants; the audit log records every grant.
- **The founder both decides and may record.** The specification's independent-approval rule is not applied to a founder who also entered the review: I have noted it as a question rather than guess.

## Which tests prove it

`tests/unit/policy-register.test.ts` (8): the seven policies and what a complete review needs. `tests/integration/policy-register.test.ts` (10): every policy OUTSTANDING with nothing filled in, and making it twice changes nothing; a setting never changes a review; one register for each company and the bureau's for its client; who can see it; no role (not the administrator, not the founder) can record without a grant; only the founder grants, to an active user of the company, with a reason, and revoked or ended grants stop working; a review is a new record with its history and evidence, incomplete ones refused and nothing stored; audit carries no advice; a conflict goes to the founder, once, only on the latest review, and is not an approval.

## Migration and rollback

`20270113090000_policy_register`: three types and five new tables (the seven policies' records, their reviews and evidence, the founder's decisions, the grants). `down.sql` drops them and is **destructive once used** (every recorded review, evidence reference, decision and grant is lost; the audit log keeps the ids, outcomes and dates), so use it only to roll the whole database back, after a backup. Round-tripped on a throwaway database. Nothing that existed before is changed.

## Legal and policy dependencies

None of this is legal advice and none of it records a legal conclusion. The reviews are the adviser's; the register waits for them.
