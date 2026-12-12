import { can, type Permission, type Role } from "@/lib/auth/permissions";

/**
 * Payroll governance step 2b: when a company is "small".
 *
 * A company is small when TWO OR FEWER of its active users can run, review, approve, lock or pay a payroll (any of the five permissions below). Only then may the
 * person who prepared a payroll also review it; the payroll is then marked self-reviewed and someone else must approve it. The count is worked out from live roles every
 * time it is needed (src/server/services/payroll-staff.ts); there is no stored switch, so it changes the moment roles or users change.
 *
 * Counting roles alone is complete: the only extra permissions a user can be given are the HR function grants (welfare, surveys, succession), and tests/unit/small-company.test.ts
 * fails if one of them ever carries a payroll-control permission.
 */
export const PAYROLL_CONTROL_PERMISSIONS = ["payroll.run", "payroll.review", "payroll.approve", "payroll.lock", "payment.manage"] as const satisfies readonly Permission[];
export const SMALL_COMPANY_MAX_PAYROLL_USERS = 2;

export const holdsPayrollControl = (role: Role): boolean => PAYROLL_CONTROL_PERMISSIONS.some((p) => can(role, p));

/**
 * The founder's decision of 2026-12-11: only an INTERNAL person counts. The platform administrator (a platform-level sign-in, not one of the company's people) and a genuinely external
 * person (an outsourced accountant or consultant, flagged external on their user record) are left out, so neither can make a small company look large or stop it being small. Platform
 * support access to a company's sensitive information is a separate matter and is never counted here.
 */
export const countsTowardsSmallCompany = (u: { role: Role; external: boolean }): boolean => holdsPayrollControl(u.role) && u.role !== "SUPER_ADMIN" && !u.external;

/** Why a person who holds a payroll-control role is NOT counted, in plain words; null when they are counted (or hold no such role). */
export function notCountedReason(u: { role: Role; external: boolean }): string | null {
  if (!holdsPayrollControl(u.role) || countsTowardsSmallCompany(u)) return null;
  return u.role === "SUPER_ADMIN" ? "Platform administrator: a platform sign-in, not one of the company's people." : "External person (for example an outsourced accountant): not counted as one of the company's own payroll users.";
}

export type SmallCompanyStatus = { count: number; max: number; eligible: boolean };
export const smallCompanyStatus = (count: number): SmallCompanyStatus => ({ count, max: SMALL_COMPANY_MAX_PAYROLL_USERS, eligible: count <= SMALL_COMPANY_MAX_PAYROLL_USERS });
