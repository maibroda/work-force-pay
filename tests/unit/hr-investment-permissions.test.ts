import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS, can, type Permission, type Role } from "@/lib/auth/permissions";

const roles = Object.keys(ROLE_PERMISSIONS) as Role[];
const holding = (p: Permission) => roles.filter((r) => can(r, p)).sort();

/**
 * HR analytics, PIECE A6 (the founder's choices of 2026-12-03): the right to record HR spending (benefit costs) and to manage HR initiatives, and one change to who may open the analytics pages. The founder approved
 * giving the HR administrator analytics.view: in A4 the HR administrator was given the right to set metric targets but could not open the pages where targets are set.
 */
describe("the HR investment right", () => {
  it("exists, and is held by the HR administrator and the company administrators (the super administrator too) and nobody else", () => {
    expect(PERMISSIONS).toContain("hr.investment.manage");
    expect(holding("hr.investment.manage" as Permission)).toEqual(["COMPANY_ADMIN", "HR_ADMIN", "SUPER_ADMIN"]);
  });

  it("is never held without being able to open the analytics pages, so the person who records can see what was recorded", () => {
    for (const r of roles) if (can(r, "hr.investment.manage" as Permission)) expect(can(r, "analytics.view"), r).toBe(true);
  });
});

describe("who may open the analytics pages", () => {
  it("now includes the HR administrator, and no other role has gained it", () => {
    const now = holding("analytics.view");
    expect(now).toContain("HR_ADMIN");
    // the roles that held it before A6, plus the HR administrator
    expect(now).toEqual(["AUDITOR", "COMPANY_ADMIN", "FINANCE", "HR_ADMIN", "PAYROLL_ADMIN", "SUPER_ADMIN"]);
  });

  it("is still not held by the roles that deal with people or clients rather than company figures", () => {
    for (const r of ["HR_OFFICER", "OPERATIONS", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"] as Role[]) expect(can(r, "analytics.view"), r).toBe(false);
  });

  it("lets the HR administrator set a metric target, now that the page can be opened", () => {
    expect(can("HR_ADMIN", "metric.target.manage")).toBe(true);
    expect(can("HR_ADMIN", "analytics.view")).toBe(true);
  });
});
