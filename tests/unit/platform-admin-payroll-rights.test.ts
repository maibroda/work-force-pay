import { describe, expect, it } from "vitest";
import { can, type Permission } from "@/lib/auth/permissions";
import type { Role } from "@/lib/auth/permissions";

/**
 * The founder's decision of 2026-12-31: the Platform Administrator may calculate, approve, lock and pay out a payroll, enter and approve its inputs and override a validation issue.
 * It replaces decision D1 of 2026-12-11, which had removed those rights. Platform-level administration and technical support stay.
 */
const PAYROLL_RIGHTS: Permission[] = ["payroll.run", "payroll.inputs", "payroll.inputs.approve", "payroll.approve", "payroll.lock", "payroll.override", "payment.manage"];

describe("the Platform Administrator and routine payroll transactions", () => {
  it.each(PAYROLL_RIGHTS)("holds %s", (perm) => {
    expect(can("SUPER_ADMIN", perm)).toBe(true);
  });

  it("still holds the platform-level functions it is there for", () => {
    for (const perm of ["payroll.review.setting", "subscription.manage", "pricebook.manage", "settings.manage", "users.manage", "audit.view", "payroll.view"] as Permission[])
      expect(can("SUPER_ADMIN", perm), perm).toBe(true);
  });

  it("changes nobody else's rights: the company roles that run payroll still do", () => {
    const holders = (perm: Permission) => (["COMPANY_ADMIN", "PAYROLL_ADMIN", "FINANCE", "HR_ADMIN", "AUDITOR", "OPERATIONS"] as Role[]).filter((r) => can(r, perm));
    expect(holders("payroll.run")).toEqual(expect.arrayContaining(["COMPANY_ADMIN", "PAYROLL_ADMIN"]));
    expect(holders("payroll.approve")).toEqual(expect.arrayContaining(["COMPANY_ADMIN", "FINANCE"]));
    expect(holders("payroll.lock")).toEqual(expect.arrayContaining(["COMPANY_ADMIN"]));
    expect(holders("payment.manage")).toEqual(expect.arrayContaining(["COMPANY_ADMIN", "FINANCE"]));
    for (const perm of PAYROLL_RIGHTS) expect(can("AUDITOR", perm), `auditor ${perm}`).toBe(false);
  });
});
