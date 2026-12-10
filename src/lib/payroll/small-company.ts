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

export type SmallCompanyStatus = { count: number; max: number; eligible: boolean };
export const smallCompanyStatus = (count: number): SmallCompanyStatus => ({ count, max: SMALL_COMPANY_MAX_PAYROLL_USERS, eligible: count <= SMALL_COMPANY_MAX_PAYROLL_USERS });
