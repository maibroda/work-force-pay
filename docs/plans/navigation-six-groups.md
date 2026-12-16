# The six-group menu (plan, 2026-12-15)

**Status: approved by the founder on 2026-12-15 ("GO with the six-item navigation"). No migration, no URL change, no permission change.** Source: the fix plan's Prompt 3, reconciled with the code in `docs/plans/fix-plan-reconciliation-2026-12-15.md`.

## What exists today
The sidebar already has one entry per **area** (Employees, HR, Payroll, Operations, Clients & contracts, Finance, Accounting, Analytics, Reports, Compliance, Sales, Bureau, Settings), 15 entries in all (docs/plans/navigation-consolidation.md). Each area's pages are tabs inside it (273 pages), and every page keeps its own address, permission and module check. The sidebar component already supports a **group** of several entries that opens and closes, and a group with one entry is a plain link. So today's 15 entries are 15 one-entry groups.

## The change
Regroup the 15 entries under the founder's six headings, plus Settings and Administration, which stays separate. Only `NAV` in `src/lib/nav.ts` changes (and the tests that pin the old group titles). No page, route, permission, module switch or area moves.

| New group (founder's names) | Entries inside it (today's areas) |
|---|---|
| Dashboard | Dashboard |
| People & Workforce | Employees, HR, Operations |
| Payroll & Compliance | Payroll, Compliance |
| Business & Contracts | Clients & contracts, Sales, Bureau |
| Finance & Accounting | Finance, Accounting |
| Reports & Analytics | Reports, Analytics |
| Settings & Administration | Settings |
| (unchanged, only for the people they are for) | Your payroll (client portal roles), My Workspace (self-service) |

Rules that stay as they are: a group is hidden when none of its entries is allowed for the person (their role, the company's modules, bureau or sales switches); an entry that is off is not shown, never greyed out; one entry in a group is a direct link. A payroll officer who may open only Payroll sees one link, "Payroll & Compliance", that opens the payroll runs page.

## Redirects
**None are needed**: no address changes. (The plan's redirect table is for a rebuild that moves pages; this does not.) A test lists every sidebar entry of the old menu and requires it to be in exactly one new group, so nothing is lost.

## Decisions taken by default ("go with your recommendations"), please correct
1. **Operations** (deployment, attendance, uniform and kit) sits in People & Workforce, because it is about where and when people work.
2. **Sales and the Bureau** sit in Business & Contracts (the bureau's clients and service desk are business, not administration).
3. **Compliance** (policy register and legal reviews) sits with Payroll.
4. Settings & Administration is one link; its tabs are unchanged.
5. The Go-to search shows the new group name as "where" (for example "Payroll & Compliance"), because it reads the group title.

## Not part of this change
Packages (Core, Outsourcing, Full) that decide which modules a company gets, breadcrumbs, Ctrl+K, "Recently used", and merging HR, workforce and personnel into one person page with tabs. The module switches already hide what is off; the packages are configuration on top of the entitlement plans and need their own plan. The sidebar grouping is display only: every page still checks permission and module on the server.

## Tests
Written before the change. New `tests/unit/navigation-six-groups.test.ts`: exactly these seven group titles in this order; each area key appears in exactly one group and in the mapping above; every href the old sidebar listed is still listed once; no group is empty; Settings & Administration is a single entry. The eight test files that looked a group up by its old title now look the entry up by its area key and keep their meaning (an area is one entry, it loses no page).
