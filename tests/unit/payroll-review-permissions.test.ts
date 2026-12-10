import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";

/**
 * Payroll governance step 1. Review is a PERMISSION, not a role. It belongs to the Payroll Administrator and to Finance, and to no one
 * else: a company administrator, the platform administrator and the tenant owner get no automatic review right just because they are
 * administrators (both admin roles are "everything except a list", so a new permission would otherwise land on them silently).
 * Only the platform administrator may switch a company's "payroll review required" setting; a company administrator may not turn it off.
 */
const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

describe("payroll.review", () => {
  it("is held by the Payroll Administrator and Finance only", () => {
    const holders = ROLES.filter((r) => can(r, "payroll.review")).sort();
    expect(holders).toEqual(["FINANCE", "PAYROLL_ADMIN"]);
  });
  it("is not held by the Company Administrator, the platform administrator, HR, the auditor or an employee", () => {
    for (const r of ["COMPANY_ADMIN", "SUPER_ADMIN", "HR_ADMIN", "HR_OFFICER", "AUDITOR", "EMPLOYEE", "OPERATIONS", "SUPERVISOR"] as const) {
      expect(can(r, "payroll.review"), r).toBe(false);
    }
  });
});

describe("payroll.review.setting (the company's 'review required' switch)", () => {
  it("is held by the platform administrator and no one else, so a company administrator cannot switch review off", () => {
    expect(ROLES.filter((r) => can(r, "payroll.review.setting"))).toEqual(["SUPER_ADMIN"]);
  });
});

describe("the review permission did not change who else can do payroll", () => {
  it("the Payroll Administrator and Finance keep what they had (run, inputs, approve for Finance)", () => {
    expect(can("PAYROLL_ADMIN", "payroll.run")).toBe(true);
    expect(can("FINANCE", "payroll.approve")).toBe(true);
    expect(can("PAYROLL_ADMIN", "payroll.approve")).toBe(false);
  });
});
