import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BellPanel, NotificationBell } from "@/components/notification-bell";

// the bell is a client component that calls a server action; the action itself is tested with the service
vi.mock("@/app/actions/notifications", () => ({ markNotificationsReadAction: async () => ({ ok: true }) }));
import { can, type Role } from "@/lib/auth/permissions";
import { QUEUES, badgeText, newestFirst, queuesFor, type InboxEntry } from "@/lib/waiting";

/** The approval inbox's pure rules (docs/plans/approval-inbox.md): which queues a role can be shown, how the bell's number reads and the order of its list. */
const keysFor = (role: Role) => queuesFor({ can: (p) => can(role, p), allowed: () => true }).filter((q) => q.decidePerm).map((q) => q.key);

describe("which queues a role can be shown", () => {
  it("gives the platform administrator no payroll approval queue (founder decision D1)", () => {
    for (const key of ["PAYROLL_RUNS", "OVERTIME", "DEDUCTIONS", "OTHER_EARNINGS", "ARREARS", "HOLIDAY_ADJUSTMENTS", "CLIENT_INPUTS"]) expect(keysFor("SUPER_ADMIN")).not.toContain(key);
  });
  it("gives the company administrator the queues of every department", () => {
    const areas = new Set(queuesFor({ can: (p) => can("COMPANY_ADMIN", p), allowed: () => true }).map((q) => q.area));
    expect([...areas].sort()).toEqual(["Bureau", "Finance", "HR", "Operations", "Payroll", "Settings"]);
  });
  it("keeps departments to their own", () => {
    expect(keysFor("FINANCE")).not.toContain("DISCIPLINE");
    expect(keysFor("HR_ADMIN")).not.toContain("JOURNALS");
    expect(keysFor("OPERATIONS")).not.toContain("INVOICES");
    expect(keysFor("AUDITOR")).toEqual([]);
    expect(keysFor("EMPLOYEE")).toEqual([]);
  });
  it("gives every queue a title, a department and a page", () => {
    for (const q of QUEUES) {
      expect(q.title.length, q.key).toBeGreaterThan(5);
      expect(q.href.startsWith("/"), q.key).toBe(true);
      expect(q.noun[0].length, q.key).toBeGreaterThan(2);
    }
    expect(new Set(QUEUES.map((q) => q.key)).size).toBe(QUEUES.length);
  });
});

describe("the bell", () => {
  it("shows nothing for zero and no wider than 99+", () => {
    expect([badgeText(0), badgeText(1), badgeText(99), badgeText(100)]).toEqual(["", "1", "99", "99+"]);
  });
  it("lists the newest first, and records with no time last", () => {
    const e = (id: string, since: string | null): InboxEntry => ({ queue: "LOANS", id, title: "t", area: "Payroll", reference: null, submittedBy: null, since, href: "/x" });
    const sorted = [e("old", "2026-12-01T09:00:00.000Z"), e("none", null), e("new", "2026-12-20T09:00:00.000Z")].sort(newestFirst);
    expect(sorted.map((x) => x.id)).toEqual(["new", "old", "none"]);
  });
});

describe("what the bell shows", () => {
  const entry: InboxEntry = { queue: "LOANS", id: "1", title: "Loan approval required", area: "Payroll", reference: "LN-7", submittedBy: "Ada Maker", since: "2026-12-22T09:00:00.000Z", href: "/payroll/loans/1" };
  const panel = (props: Partial<Parameters<typeof BellPanel>[0]>) => renderToStaticMarkup(createElement(BellPanel, { total: 0, entries: [], failed: false, ...props }));

  it("gives each item its heading, department, reference, who raised it, the date and a link", () => {
    const html = panel({ total: 1, entries: [entry] });
    for (const part of ["Loan approval required", "Payroll · LN-7", "From Ada Maker", "22 Dec 2026", "Awaiting decision", 'href="/payroll/loans/1"']) expect(html).toContain(part);
  });
  it("says so when nothing is waiting, while loading and when it could not load", () => {
    expect(panel({})).toContain("Nothing is waiting for you.");
    expect(panel({ entries: null })).toContain("Loading");
    expect(panel({ failed: true, entries: [entry], total: 1 })).toContain("could not be loaded");
  });
  it("says when only the newest are listed", () => {
    expect(panel({ total: 140, entries: [entry] })).toContain("Showing the newest 1 of 140");
  });
  it("marks what is new, offers to mark it read, and links to the history", () => {
    const fresh = panel({ total: 1, entries: [{ ...entry, unread: true }], unread: 1 });
    expect(fresh).toContain(">New<");
    expect(fresh).toContain("Mark all as read");
    expect(fresh).toContain('href="/notifications"');
    const seen = panel({ total: 1, entries: [{ ...entry, unread: false }], unread: 0 });
    expect(seen).not.toContain(">New<");
    expect(seen).not.toContain("Mark all as read");
  });
  it("starts with no number and says so to a screen reader", () => {
    const html = renderToStaticMarkup(createElement(NotificationBell));
    // before the first answer it makes no claim either way
    expect(html).toContain('aria-label="Waiting for you"');
    expect(html).not.toContain("bell-count");
  });
});
