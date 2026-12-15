# Phase F: navigation and dashboards (re-scoped after inspection, 2026-12-15)

Source: `docs/plans/platform-redesign-audit-2026-12-14.md`, row F ("consolidate 316 links into six workspaces, global search, role dashboards"). The founder said "go with your recommendations on F". Before building, the code was measured, and the audit row turned out to describe a problem the app mostly no longer has.

## What exists (measured on main 924ad7e, `src/lib/nav.ts`)
- **Sidebar: 15 entries, one per area** (Dashboard, Sales, Your payroll, Bureau, Employees, HR, Payroll, Operations, Clients & contracts, Finance, Accounting, Analytics, Reports, Compliance, Settings), each shown only if the person may open something in it. Not 63 groups.
- **Inside each area: two rows of tabs** (the jobs, then the pages of the job): 273 pages across 14 areas (HR 46, Reports 40, Payroll 28, Sales 26, My Workspace 29, Settings 15 ...). The audit's "316 links in 63 groups" counted these inner pages and the job groups as if they were all in the sidebar.
- **Global "Go to" search** (`src/components/go-to.tsx`, `searchPages` in nav.ts): press / anywhere, type part of a page name, jump. It lists only pages the person may open. It searches page names, not records (not employees, clients or invoices).
- **Dashboard** (`src/app/(app)/page.tsx`): one payroll and operations page for every role that has `dashboard.view`. Only client, business-development and sales roles are redirected to their own home. An HR administrator, a finance director and a payroll officer see the same page.
- Guard tests already exist and are not to be weakened: navigation-areas, navigation-settings, navigation-finance/hr/operations/reports/sales, nav-routes, employees-navigation, profile-nav, entitlements-entry-points.

## Recommendation
1. **Do not collapse the 15 sidebar entries into six "workspaces".** It is already one entry per area, a person sees only the entries they can open (about six to nine for most roles), and a regrouping would rename and move entries across ten or more guard tests for a taste difference, with a real risk of hiding a page from someone who needs it.
2. **Build a role-aware home instead**: a "What needs you" panel at the top of the dashboard that lists, for the signed-in person only, the queues that are waiting on them with a count and a link. Built only from queues that already exist and only for permissions the person holds (attendance approval, pay-rate approvals, detail change requests, training requests, data access requests, module requests, payroll approvals, rule verification). It must apply the same maker/checker separation each queue already applies (a person is never shown, or counted for, something they are barred from approving). No migration; read-only; counts come from existing services.
3. **Search records** (employees, clients) is a separate, later piece: it needs its own permission, masking and tenant tests, and must never show NIN, BVN or bank details.
4. Dashboards per role depend on multi-role users (phase C). Until C, "role" means the one role a person has.

## Not done
Nothing has been built for F. This note records the measurement and the recommendation. The choice of which queues the home shows, and in what order, is the founder's.

## Built (2026-12-15, after the founder said "go with your recommendations")
"What needs you" panel at the top of the dashboard, read-only, NO migration. Files: `src/lib/waiting.ts` (which queues apply, wording), `src/server/services/waiting-on-me.ts` (the counts), `src/components/waiting-on-me.tsx`, one line in `src/app/(app)/page.tsx`.

Queues (the six with a clear "waiting on this person" rule, minus one): attendance days, pay rate proposals, bank/tax/pension change requests, training requests, data access requests. A queue is shown only if the person holds BOTH the permission to open its page and the permission to decide in it, and the company's modules include the page. Each count applies the separation rule the queue applies on decision (own recordings, proposals, requests and own pay or details are never counted).

**Module requests were left out**: only platform staff can decide them and they cannot open the dashboard, so the panel would show it to nobody; the layout already has a banner for it.
**Payroll approvals and rule verification are not in this slice** (their separation rules are the careful ones; they come next if you want them).
**Overdue** data requests are counted and shown first. The count is the legal due date passed, not "due soon".
