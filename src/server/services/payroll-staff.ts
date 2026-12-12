/**
 * Who in a company can run, review, approve, lock or pay a payroll, and whether that makes it "small" (payroll governance step 2b).
 * Worked out from the live users every time; never stored. See src/lib/payroll/small-company.ts for the rule.
 */
import type { Role } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { holdsPayrollControl, notCountedReason, smallCompanyStatus, type SmallCompanyStatus } from "@/lib/payroll/small-company";
import { db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { revokeActiveExceptions } from "./approval-exception-store";

const CONTROL_ROLES = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => holdsPayrollControl(r));

const activeToday = (now: Date) => {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { active: true, OR: [{ accessEndsOn: null }, { accessEndsOn: { gte: today } }] };
};

/**
 * The company's active INTERNAL users who hold a payroll-control permission through their role. A switched-off user, one whose access has ended, the platform administrator and a
 * genuinely external person (the founder's decision of 2026-12-11) are not counted.
 */
export async function payrollControlStaff(orgId: string, client: Tx | typeof db = db, now: Date = new Date()) {
  return client.user.findMany({
    where: { organizationId: orgId, ...activeToday(now), role: { in: CONTROL_ROLES.filter((r) => r !== "SUPER_ADMIN") }, external: false },
    select: { id: true, name: true, email: true, role: true, external: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
}

/** Everyone active who holds a payroll-control role, counted or not, each with the reason they are left out (null when counted). For the owner's control report; counts nothing. */
export async function payrollControlPeople(orgId: string, client: Tx | typeof db = db, now: Date = new Date()) {
  const rows = await client.user.findMany({
    where: { organizationId: orgId, ...activeToday(now), role: { in: CONTROL_ROLES } },
    select: { id: true, name: true, email: true, role: true, external: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => {
    const reason = notCountedReason(r);
    return { ...r, counted: reason === null, reason };
  });
}

export async function smallCompanyFor(orgId: string, client: Tx | typeof db = db) {
  const staff = await payrollControlStaff(orgId, client);
  return { ...smallCompanyStatus(staff.length), userIds: staff.map((s) => s.id), staff };
}

/** True when the company is small AND this person is one of the people counted. Someone who is not a user of the company (bureau staff, a made-up sign-in) is never allowed. */
export async function mayReviewOwnPayroll(orgId: string, userId: string, client: Tx | typeof db = db): Promise<boolean> {
  const s = await smallCompanyFor(orgId, client);
  return s.eligible && s.userIds.includes(userId);
}

const brief = (s: SmallCompanyStatus) => ({ count: s.count, eligible: s.eligible });

/**
 * Runs a change to the company's users and, if it changed how many of them can run payroll, writes an audit entry saying so (before and after). Adding or switching
 * off such a person can make a company small or stop it being small, and that must be visible.
 */
export async function trackingEligibility<T>(ctx: Ctx, cause: string, change: () => Promise<T>): Promise<T> {
  const before = smallCompanyStatus((await payrollControlStaff(ctx.orgId)).length);
  const result = await change();
  const after = smallCompanyStatus((await payrollControlStaff(ctx.orgId)).length);
  if (before.count !== after.count) {
    await logAudit(ctx, { action: "PAYROLL_SMALL_COMPANY_CHANGED", entity: "Organization", entityId: ctx.orgId, oldValue: { ...brief(before) }, newValue: { before: brief(before), after: brief(after), cause } });
    // The sole-operator exception needs exactly ONE person who can run payroll. The moment that stops being true, every exception not yet used ends; approvals already given stand.
    if (after.count !== 1) {
      await revokeActiveExceptions(ctx, after.count > 1 ? "A second person who can run payroll became active, so the sole-operator exception no longer applies." : "Nobody can run payroll now, so the sole-operator exception no longer applies.");
    }
  }
  return result;
}
