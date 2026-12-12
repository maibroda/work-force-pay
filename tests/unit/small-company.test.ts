import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { FUNCTION_PERMISSIONS } from "@/lib/hr-functions";
import { PAYROLL_CONTROL_PERMISSIONS, SMALL_COMPANY_MAX_PAYROLL_USERS, countsTowardsSmallCompany, holdsPayrollControl, notCountedReason, smallCompanyStatus } from "@/lib/payroll/small-company";

/**
 * Payroll governance step 2b: a company is "small" when two or fewer of its active users can run, review, approve, lock or pay a payroll. Only then may the person
 * who prepared a payroll also review it (the approver must still be someone else). The count is worked out from live roles every time; nothing is stored.
 */
describe("who counts as a payroll-control user", () => {
  it("is anyone whose role holds any of the five payroll-control permissions", () => {
    expect([...PAYROLL_CONTROL_PERMISSIONS].sort()).toEqual(["payment.manage", "payroll.approve", "payroll.lock", "payroll.review", "payroll.run"]);
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"] as Role[]) expect(holdsPayrollControl(role), role).toBe(true);
  });

  it("is not HR, the auditor, operations, supervisors or employees", () => {
    for (const role of ["HR_ADMIN", "HR_OFFICER", "AUDITOR", "OPERATIONS", "SUPERVISOR", "EMPLOYEE"] as Role[]) expect(holdsPayrollControl(role), role).toBe(false);
  });

  it("agrees with the permission table for every role", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
      expect(holdsPayrollControl(role), role).toBe(PAYROLL_CONTROL_PERMISSIONS.some((p) => can(role, p)));
    }
  });

  it("cannot be reached through an HR function grant, so counting roles alone is complete", () => {
    const grantable = Object.values(FUNCTION_PERMISSIONS).flat();
    for (const p of PAYROLL_CONTROL_PERMISSIONS) expect(grantable, p).not.toContain(p);
  });
});

describe("whether a company is small", () => {
  it("is small at two payroll-control users or fewer, and not at three", () => {
    expect(SMALL_COMPANY_MAX_PAYROLL_USERS).toBe(2);
    expect(smallCompanyStatus(1)).toEqual({ count: 1, max: 2, eligible: true });
    expect(smallCompanyStatus(2).eligible).toBe(true);
    expect(smallCompanyStatus(3)).toEqual({ count: 3, max: 2, eligible: false });
  });
});

/**
 * The founder's decision of 2026-12-11: the platform administrator and genuinely external people (an outsourced accountant or consultant) never count towards a company's
 * payroll-control users, so a platform or outsourced sign-in can neither make a company look bigger than it is nor stop it being small.
 */
describe("who counts towards a company being small", () => {
  it("counts an internal person whose role holds a payroll-control permission", () => {
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"] as Role[]) expect(countsTowardsSmallCompany({ role, external: false }), role).toBe(true);
  });

  it("never counts the platform administrator: that role holds no payroll-control right (decision D1, 2026-12-11), and the explicit exclusion stays as a second guard", () => {
    expect(holdsPayrollControl("SUPER_ADMIN")).toBe(false);
    expect(countsTowardsSmallCompany({ role: "SUPER_ADMIN", external: false })).toBe(false);
  });

  it("never counts a genuinely external person, whatever their role", () => {
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"] as Role[]) expect(countsTowardsSmallCompany({ role, external: true }), role).toBe(false);
  });

  it("says why somebody is left out", () => {
    expect(notCountedReason({ role: "SUPER_ADMIN", external: false })).toBeNull(); // holds no payroll-control right, so is not in the owner's list at all
    expect(notCountedReason({ role: "FINANCE", external: true })).toMatch(/external/i);
    expect(notCountedReason({ role: "FINANCE", external: false })).toBeNull();
  });
});
