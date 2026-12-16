import { describe, expect, it } from "vitest";
import { AREAS, NAV, SELF_NAV } from "@/lib/nav";

/**
 * The six-group menu (docs/plans/navigation-six-groups.md; the founder's decision of 2026-12-15): the sidebar's fifteen entries sit under six headings
 * plus Settings & Administration. Nothing about a page changes: only where its entry is listed.
 */
const GROUPS = ["Dashboard", "People & Workforce", "Payroll & Compliance", "Business & Contracts", "Finance & Accounting", "Reports & Analytics", "Settings & Administration", "Your payroll"];

// the entry each of the old fifteen one-entry groups led to
const OLD_ENTRIES: Array<[title: string, href: string, area?: string]> = [
  ["Dashboard", "/"],
  ["Sales", "/sales/leads", "sales"],
  ["Your payroll", "/portal", "portal"],
  ["Bureau", "/bureau", "bureau"],
  ["Employees", "/employees"],
  ["HR", "/hr", "hr"],
  ["Payroll", "/payroll/runs", "payroll"],
  ["Operations", "/operations/activation", "operations"],
  ["Clients & contracts", "/clients", "clients"],
  ["Finance", "/finance/invoices", "finance"],
  ["Accounting", "/accounting/journals", "accounting"],
  ["Analytics", "/analytics/payroll", "analytics"],
  ["Reports", "/reports", "reports"],
  ["Compliance", "/compliance", "compliance"],
  ["Settings", "/settings/organization", "settings"],
];

const WHERE: Record<string, string> = {
  "/": "Dashboard",
  "/employees": "People & Workforce",
  "/hr": "People & Workforce",
  "/operations/activation": "People & Workforce",
  "/payroll/runs": "Payroll & Compliance",
  "/compliance": "Payroll & Compliance",
  "/clients": "Business & Contracts",
  "/sales/leads": "Business & Contracts",
  "/bureau": "Business & Contracts",
  "/finance/invoices": "Finance & Accounting",
  "/accounting/journals": "Finance & Accounting",
  "/reports": "Reports & Analytics",
  "/analytics/payroll": "Reports & Analytics",
  "/settings/organization": "Settings & Administration",
  "/portal": "Your payroll",
};

describe("the six-group menu", () => {
  it("has these groups, in this order, and no others", () => {
    expect(NAV.map((g) => g.title)).toEqual(GROUPS);
  });

  it("lists each of the old fifteen entries exactly once, under the group the plan names, with its address and area unchanged", () => {
    const flat = NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title })));
    expect(flat).toHaveLength(OLD_ENTRIES.length);
    for (const [, href, area] of OLD_ENTRIES) {
      const hits = flat.filter((i) => i.href === href);
      expect(hits, `${href} is listed once`).toHaveLength(1);
      expect(hits[0].group, `${href} sits under ${WHERE[href]}`).toBe(WHERE[href]);
      expect(hits[0].area).toBe(area);
    }
  });

  it("keeps each entry's own label (the entry is the area, only the heading above it is new)", () => {
    const labels = Object.fromEntries(NAV.flatMap((g) => g.items).map((i) => [i.href, i.label]));
    for (const [title, href] of OLD_ENTRIES) expect(labels[href]).toBe(title === "Employees" ? "Employees" : title);
  });

  it("puts every area into some group: no area can be reached only by address", () => {
    const inMenu = new Set([...NAV, ...SELF_NAV].flatMap((g) => g.items.map((i) => i.area)).filter(Boolean));
    for (const a of AREAS) expect(inMenu.has(a.key), `${a.key} has a sidebar entry`).toBe(true);
  });

  it("has no empty group, and Settings & Administration is one entry (a direct link)", () => {
    for (const g of NAV) expect(g.items.length).toBeGreaterThan(0);
    expect(NAV.find((g) => g.title === "Settings & Administration")!.items).toHaveLength(1);
    expect(NAV.find((g) => g.title === "Dashboard")!.items).toHaveLength(1);
  });

  it("leaves My Workspace where it was, separate from the six", () => {
    expect(SELF_NAV.map((g) => g.title)).toEqual(["My Workspace"]);
  });
});
