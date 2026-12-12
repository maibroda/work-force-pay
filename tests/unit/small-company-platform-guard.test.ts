import { describe, expect, it, vi } from "vitest";
import type { Permission, Role } from "@/lib/auth/permissions";

/**
 * The platform administrator holds NO payroll-control right today (founder decision D1, 2026-12-11), so tests/unit/small-company.test.ts can no longer show that the explicit
 * exclusion in src/lib/payroll/small-company.ts does anything on its own. This file puts those rights BACK for that one role, in this file only, to prove the exclusion still keeps a
 * platform sign-in out of the count, and out for the right reason, if the role table ever changes: a platform sign-in must never make a small company look large, or stop it being small.
 */
vi.mock("@/lib/auth/permissions", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/permissions")>();
  return { ...real, can: (role: Role, permission: Permission) => (role === "SUPER_ADMIN" ? true : real.can(role, permission)) };
});

import { countsTowardsSmallCompany, holdsPayrollControl, notCountedReason, smallCompanyStatus } from "@/lib/payroll/small-company";

describe("the platform administrator guard, if that role ever held payroll rights again", () => {
  it("the set-up of this file is real: with the rights put back, the role does hold payroll control", () => {
    expect(holdsPayrollControl("SUPER_ADMIN")).toBe(true);
    expect(holdsPayrollControl("PAYROLL_ADMIN")).toBe(true);
  });

  it("still never counts the platform administrator, internal or not", () => {
    expect(countsTowardsSmallCompany({ role: "SUPER_ADMIN", external: false })).toBe(false);
    expect(countsTowardsSmallCompany({ role: "SUPER_ADMIN", external: true })).toBe(false);
  });

  it("still counts an internal payroll person, so the guard is not simply refusing everyone", () => {
    expect(countsTowardsSmallCompany({ role: "PAYROLL_ADMIN", external: false })).toBe(true);
  });

  it("still says why: a platform sign-in, not an external person", () => {
    expect(notCountedReason({ role: "SUPER_ADMIN", external: false })).toMatch(/platform/i);
    expect(notCountedReason({ role: "FINANCE", external: true })).toMatch(/external/i);
  });

  it("a platform sign-in neither makes a small company look large nor stops it being small", () => {
    const staff = [{ role: "PAYROLL_ADMIN" as Role, external: false }, { role: "FINANCE" as Role, external: false }];
    expect(smallCompanyStatus(staff.filter(countsTowardsSmallCompany).length)).toMatchObject({ eligible: true });
    const withPlatform = [...staff, { role: "SUPER_ADMIN" as Role, external: false }];
    expect(withPlatform.filter(countsTowardsSmallCompany)).toHaveLength(2);
    expect(smallCompanyStatus(withPlatform.filter(countsTowardsSmallCompany).length)).toMatchObject({ eligible: true });
  });
});
