import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { FUNCTION_PERMISSIONS } from "@/lib/hr-functions";
import { PAYROLL_CONTROL_PERMISSIONS, SMALL_COMPANY_MAX_PAYROLL_USERS, holdsPayrollControl, smallCompanyStatus } from "@/lib/payroll/small-company";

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
