import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can, type Permission } from "@/lib/auth/permissions";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { disableTotp } from "@/server/services/security";
import { canCtx } from "@/lib/hr-functions";
import { countsTowardsSmallCompany } from "@/lib/payroll/small-company";
import { AREA_LABELS, supportCtxRole } from "@/lib/support-access";
import { approveRun, lockRun, overrideIssue, runPayroll, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { approveOtherEarning, createOtherEarning } from "@/server/services/inputs";
import { createEmployee } from "@/server/services/employees";
import { getCase, listCases, raiseCase } from "@/server/services/relations";
import { welfareSummary } from "@/server/services/welfare";
import { isolatedOrg, uid } from "../helpers";

/**
 * The founder's decision of 2026-12-31: the platform administrator (SUPER_ADMIN) may run, approve, lock and pay payroll, and open welfare cases
 * (docs/plans/platform-admin-full-access.md). It replaces decision D1 of 2026-12-11 and, for this role only, the welfare decision of 2026-11-10.
 * What does not change: one person cannot do two steps of one payroll, the company administrator still has no welfare right, a support session stays
 * read-only, and the platform administrator is not counted as one of a company's own payroll people. Every person, company and amount here is invented.
 */
const RIGHTS: Permission[] = ["payroll.run", "payroll.inputs", "payroll.inputs.approve", "payroll.approve", "payroll.issue", "payroll.lock", "payroll.override", "payment.manage", "payroll.reconcile", "welfare.manage"];
const ID = "does-not-exist";
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const message = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

async function pendingRun(preparer: (t: Awaited<ReturnType<typeof isolatedOrg>>) => Ctx) {
  const t = await isolatedOrg();
  const prep = preparer(t);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "PENDING_APPROVAL", employeeCount: 0, calculatedBy: prep.name, preparedByUserIds: [prep.userId], submittedByUserId: prep.userId },
  });
  return { t, prep, run };
}

describe("the platform administrator may run, approve, lock and pay payroll", () => {
  it("holds each of those rights and the welfare right", () => {
    for (const p of RIGHTS) expect(can("SUPER_ADMIN", p), p).toBe(true);
  });

  it("is no longer refused for want of permission on any payroll step", async () => {
    const t = await isolatedOrg();
    const su = t.ctx("SUPER_ADMIN", null, 1);
    const calls: [string, () => Promise<unknown>][] = [
      ["calculate", () => runPayroll(su, ID)],
      ["submit", () => submitForApproval(su, ID)],
      ["approve", () => approveRun(su, ID)],
      ["lock", () => lockRun(su, ID)],
      ["create payment files", () => createPaymentBatches(su, ID)],
      ["mark paid", () => markBatchPaid(su, ID)],
      ["enter an input", () => createOtherEarning(su, { employeeId: ID, periodId: ID, name: "x", amount: 1, reason: "test reason" } as never)],
      ["approve an input", () => approveOtherEarning(su, ID)],
      ["override a validation issue", () => overrideIssue(su, ID, "A documented reason for the override")],
    ];
    for (const [step, call] of calls) expect(await message(call()), step).not.toMatch(/permission/i);
  }, 120_000);

  it("still cannot approve a payroll it prepared or submitted itself", async () => {
    const w = await pendingRun((t) => t.ctx("SUPER_ADMIN", null, 1));
    await expect(approveRun(w.prep, w.run.id)).rejects.toThrow(/someone else has to approve/i);
  }, 120_000);

  it("may be the approver of a payroll someone else prepared", async () => {
    const w = await pendingRun((t) => t.ctx("PAYROLL_ADMIN", null, 1));
    expect(await message(approveRun(w.t.ctx("SUPER_ADMIN", null, 2), w.run.id))).not.toMatch(/permission|someone else/i);
  }, 120_000);
});

describe("the platform administrator may open welfare cases", () => {
  it("lists one, reads it in full and sees the summary", async () => {
    const t = await isolatedOrg();
    const login = async (role: Ctx["role"], employeeId: string | null = null): Promise<Ctx> => {
      const u = await db.user.create({ data: { organizationId: t.org.id, email: `${uid()}@full.test`, name: `${role} ${uid()}`, role, passwordHash: "x", employeeId } });
      return { userId: u.id, orgId: t.org.id, role, name: u.name, email: u.email, employeeId };
    };
    const hr = await login("HR_ADMIN");
    const worker = await createEmployee(hr, { firstName: "Gbenga", lastName: "Supported", employmentDate: "2023-01-05", categoryId: t.guardId });
    const c = await raiseCase(await login("EMPLOYEE", worker.id), { type: "WELFARE", welfareKind: "BEREAVEMENT", summary: "A bereavement", description: "Invented text for this test only" } as never);
    const su = await login("SUPER_ADMIN");
    expect((await listCases(su, {})).map((x) => x.id)).toContain(c.id);
    expect(await getCase(su, c.id)).toMatchObject({ redacted: false, description: "Invented text for this test only" });
    await expect(welfareSummary(su, {} as never)).resolves.toBeDefined();
  }, 120_000);
});

describe("the platform administrator always needs two-step sign-in", () => {
  const person = async (orgId: string, enrolled: boolean) => {
    const u = await db.user.create({ data: { organizationId: orgId, email: `${uid()}@full.test`, name: `Platform ${uid()}`, role: "SUPER_ADMIN", passwordHash: "x", totpEnabled: enrolled } });
    return { userId: u.id, orgId, role: "SUPER_ADMIN" as const, name: u.name, email: u.email, employeeId: null };
  };

  it("is kept out until it is set up, in a company with no two-factor setting of its own", async () => {
    const t = await isolatedOrg();
    expect((await twoFactorStateFor(await person(t.org.id, false))).state).toBe("BLOCKED");
    expect((await twoFactorStateFor(await person(t.org.id, true))).state).toBe("ENROLLED");
  }, 120_000);

  it("cannot switch it off", async () => {
    const t = await isolatedOrg();
    await expect(disableTotp(await person(t.org.id, true), "000000")).rejects.toThrow(/can't be turned off/i);
  }, 120_000);
});

describe("what does not change", () => {
  it("the company administrator still has no welfare right", () => {
    expect(can("COMPANY_ADMIN", "welfare.manage")).toBe(false);
  });

  it("a support session can neither change a payroll nor open a welfare case, whatever areas it was given", () => {
    const ctx: Ctx = { userId: "su", orgId: "o", role: supportCtxRole as never, name: "Support", email: "s@x.test", employeeId: null, supportGrant: { id: "g", areas: Object.keys(AREA_LABELS), endsAt: new Date(Date.now() + 3_600_000).toISOString() } };
    for (const p of RIGHTS) expect(canCtx(ctx, p), p).toBe(false);
  });

  it("the platform administrator is not counted as one of a company's own payroll people", () => {
    expect(countsTowardsSmallCompany({ role: "SUPER_ADMIN", external: false })).toBe(false);
  });
});
