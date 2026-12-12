# Explain-back note: the Platform Administrator is not a payroll user, piece P2 (no migration)

Plan: `docs/plans/payroll-controls-phase2-plan.md` (PR #345). Decision: founder, 2026-12-11 (D1: yes).

**What the code now does, step by step**

1. Every user has a role, and each role holds a list of rights. The Platform Administrator's list was "everything except a few". It now also excludes seven routine payroll transaction rights: **calculate a payroll, enter payroll inputs, approve payroll inputs, approve a payroll, lock a payroll, override a validation issue, pay (create payment batches and mark them paid)**.
2. The server checks the right before it does anything else, so a refusal happens before any record is read. Hiding a button is not what protects this.
3. The Platform Administrator keeps what the platform needs: switching a company's payroll review setting, subscriptions, the price book, settings and users, the audit log, and read access to payroll screens.
4. Company roles are unchanged: the Payroll Administrator calculates, Finance approves and pays, the Company Administrator holds all of them.

**Where each rule comes from.** The founder's decision of 2026-12-11 (D1) and the requirement that the platform administrator is not counted as a company payroll user (already done in the owner's report, PR #344).

**What could go wrong.** The demo company's platform login can no longer run a payroll; a company login must. The platform administrator can still *read* payroll screens until the break-glass grant (piece P3) replaces blanket read access. Nothing else changes.

**Worked example.** A platform administrator opens a company's payroll and presses Approve: before, the system would let it approve if it was not the preparer; now the server answers "You do not have permission", and the same for lock and for paying a batch.

**Which tests prove it.** `tests/unit/platform-admin-payroll-rights.test.ts` (each of the seven rights is not held; platform functions kept; company roles unchanged) and `tests/integration/platform-admin-payroll-refused.test.ts` (the server refuses nine real actions with the permission message, before looking anything up; the same calls by company roles are not refused for permission).
