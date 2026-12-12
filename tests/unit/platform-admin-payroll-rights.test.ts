import { describe, expect, it } from "vitest";
import { can, type Permission } from "@/lib/auth/permissions";
import type { Role } from "@/lib/auth/permissions";

/**
 * Payroll controls phase 2, piece P2 (docs/plans/payroll-controls-phase2-plan.md; founder's decision D1, 2026-12-11): the Platform Administrator can no longer calculate, approve,
 * lock or pay out a company's payroll, nor enter or approve its payroll inputs, nor override a validation issue. Platform-level administration and technical support stay.
 */
const REMOVED: Permission[] = ["payroll.run", "payroll.inputs", "payroll.inputs.approve", "payroll.approve", "payroll.lock", "payroll.override", "payment.manage"];

describe("the Platform Administrator and routine payroll transactions", () => {
  it.each(REMOVED)("does not hold %s", (perm) => {
    expect(can("SUPER_ADMIN", perm)).toBe(false);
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
    for (const perm of REMOVED) expect(can("AUDITOR", perm), `auditor ${perm}`).toBe(false);
  });
});
