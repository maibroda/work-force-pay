# Plan: naming who may approve switching the minimum wage requirement off

Status: PLAN ONLY, nothing built. For the founder's decision. Date: 2026-12-15. Follows the minimum wage slices 1b-D1 (#367) and 1b-D2 (#372).

## 1. The problem in one paragraph

Switching the requirement OFF for a company needs a request by one person and approval by a different person who holds the right `minimumwage.setting.approve`. Today only the **Company Administrator** role holds that right, and this system has **no custom roles**, so nobody else can be given it. A company with one Company Administrator therefore **cannot switch the requirement off at all** (the page says so). That is safe, but it may be too strict, and my earlier statement that a custom role could fix it was wrong. The question is who, besides a second Company Administrator, may be named as the approver, and **who has the authority to name them**.

## 2. What exists today (read from the code, 2026-12-15)

- **`UserPolicyGrant`** (`src/server/services/policy-register.ts`): a named-person grant with a reason, an optional last day, revoke-not-delete, and audit. Capabilities today: `RECORD_REVIEW` and `APPROVE_ACTIVATION`. **Two limits make it a poor fit:** it is held in the policy OWNER's company (the bureau, or the company itself) and may be given only to a user of that owning company; and it is granted by the founder (`policy.grants.manage`). It cannot name a client company's own staff.
- **HR officers** (`hr-officers` service and page): the Company Administrator appoints a separate officer account and grants HR functions from a fixed list. It is specific to HR functions and to a switched-off-able account; it is not a general "named right".
- **Roles** (`can(role, right)`): fixed list; no custom roles; no per-person rights other than the two mechanisms above.

## 3. Options

**A. The Company Administrator names the approver.** Simple, but a single administrator could name a colleague and then ask, so the "second authorised person" is whoever that administrator picks. Weak as an independent control. Not recommended on its own.

**B. An independent authority names the approver (recommended).** The authority is the owner of the policy register: the **bureau** for a bureau client, the **platform administrator** for a stand-alone company (the same owner `policyOwnerOrgId` already finds). They name one or more users of the CLIENT company, with a reason and an optional last day; the grant is revoked, never deleted. A person named this way approves or declines under the same rules as today (never their own request, a reason of 20 characters, audit with ids only). This keeps a real second person without needing two Company Administrators, and matches your existing idea that the founder or bureau grants such rights to named people.

**C. Change nothing.** A company that wants the requirement off appoints a second Company Administrator first. No code. The cost is friction for small companies; the benefit is nothing new to get wrong. Reasonable if few companies will ever switch it off.

## 4. What B would add (if you choose it)

- **One migration (needs your separate "go"):** table `MinimumWageApproverGrant` with `organizationId` (the client company), `userId`, `reason`, `grantedByUserId`, `grantedByOrganizationId`, `grantedAt`, `endsOn`, `revokedAt`, `revokedByUserId`; an index on company and user; a check that a revoked row names who revoked it. `down.sql` refuses to run while rows exist.
- **One new right** for the granting authority (for example `minimumwage.approver.grant`), held by the bureau's authorised staff and the platform administrator, **never** by a Company Administrator. The decision check in `decideMinimumWageChange` becomes: the person holds the role right OR an active grant. The existing database checks (asker cannot decide their own request) stay.
- **Two small screens:** a bureau page (or section of the client page) to name and revoke approvers; the company page shows who may approve.
- **Audit:** granted and revoked entries carry ids and dates, never the reason text.
- **Tests first:** the grant is scoped to its company (another company's grant never counts); an ended or revoked grant does not count; a Company Administrator cannot grant; the asker still cannot decide their own request even with a grant; the two-administrator path still works.

## 5. Slices if B is chosen

1. Migration, service and tests (no screens). 2. Screens and browser check. Each ends with the report and an explain-back note, and waits for your word.

## 6. Questions for the founder

1. **Option A, B or C?** My recommendation is B if small companies will need to switch the requirement off, otherwise C.
2. **If B:** is the granting authority the bureau for bureau clients and the platform administrator for stand-alone companies (my proposal), or only the platform administrator?
3. **If B:** may a named approver be an external adviser's login at the client, or only an employee user of that company?
4. **If B:** should a grant need an end date (for example one year), or may it run until revoked?

## 7. What this does not do

It does not change the gate (slice 1b-C), the setting's default (ON), the 20-character reason, or who may ASK to switch it off (`settings.manage`). It gives nobody a way to make an unverified rule verified.
