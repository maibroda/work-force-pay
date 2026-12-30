import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { approvalOverview, waitingOnMe } from "@/server/services/waiting-on-me";
import { isolatedOrg, uid } from "../helpers";

/** docs/plans/admin-approvals-steps-2-5.md, step 3: the company administrator sees everything waiting in their company, as numbers and dates, and decides nothing from it. Invented data only. */

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
async function actor(orgId: string, role: Ctx["role"]): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `over.${uid()}${uid()}@overview.test`.toLowerCase(), name: `Overview ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function world() {
  const t = await isolatedOrg();
  const orgId = t.org.id;
  const admin = await actor(orgId, "COMPANY_ADMIN");
  const hr = await actor(orgId, "HR_ADMIN");
  const person = await db.employee.create({ data: { organizationId: orgId, employeeNumber: `OV-${uid()}`, firstName: "Ivy", lastName: "Zzqhidden", employmentDate: day("2020-01-06"), categoryId: t.guardId } });
  const access = (receivedOn: string, dueOn: string) =>
    db.dataAccessRequest.create({ data: { organizationId: orgId, requestNumber: `DA${uid()}`, employeeId: person.id, requesterName: "Zzqhidden Person", receivedOn: day(receivedOn), dueOn: day(dueOn), createdBy: "Test" } });
  return { t, orgId, admin, hr, access };
}
const row = async (ctx: Ctx, key: string) => (await approvalOverview(ctx)).rows.find((r) => r.key === key);

describe("the approval overview", () => {
  it("counts an item the administrator raised, which the bell rightly leaves out", async () => {
    const w = await world();
    await db.payrollRun.create({
      data: { organizationId: w.orgId, runNumber: 1, status: "PENDING_APPROVAL", preparedByUserIds: [w.admin.userId], submittedBy: w.admin.name, submittedByUserId: w.admin.userId, submittedAt: day("2079-03-05"), periodId: (await db.payrollPeriod.create({ data: { organizationId: w.orgId, name: "March 2079", year: 2079, month: 3, startDate: day("2079-03-01"), endDate: day("2079-03-31") } })).id },
    });
    expect((await waitingOnMe(w.admin)).find((i) => i.key === "PAYROLL_RUNS")).toBeUndefined();
    const r = await row(w.admin, "PAYROLL_RUNS");
    expect(r).toMatchObject({ count: 1, area: "Payroll", overdue: 0 });
    expect(r!.oldest).toContain("2079-03-05");
    expect(r!.deciders).toContain("Company Administrator");
  });

  it("is for administrators only, and never shows another company's items", async () => {
    const w = await world();
    const other = await world();
    await other.access("2079-01-01", "2079-02-01");
    await expect(approvalOverview(w.hr)).rejects.toThrow();
    expect((await approvalOverview(w.admin)).total).toBe(0);
  });

  it("says which are past their legal date, and holds no name", async () => {
    const w = await world();
    await w.access("2001-01-01", "2001-02-01");
    await w.access("2079-01-01", "2079-02-01");
    const out = await approvalOverview(w.admin);
    expect(out.rows.find((r) => r.key === "DATA_REQUESTS")).toMatchObject({ count: 2, overdue: 1 });
    expect(JSON.stringify(out)).not.toContain("Zzqhidden");
  });

  it("lists recent approvals and refusals from the audit log, this company's only", async () => {
    const w = await world();
    const other = await world();
    await db.auditLog.create({ data: { organizationId: w.orgId, userId: w.hr.userId, userName: w.hr.name, action: "LEAVE_APPROVE", entity: "LeaveRequest", entityId: "x" } });
    await db.auditLog.create({ data: { organizationId: w.orgId, userId: w.hr.userId, userName: w.hr.name, action: "EMPLOYEE_UPDATE", entity: "Employee", entityId: "y" } });
    await db.auditLog.create({ data: { organizationId: other.orgId, userId: other.hr.userId, userName: other.hr.name, action: "LEAVE_REJECT", entity: "LeaveRequest", entityId: "z" } });
    expect((await approvalOverview(w.admin)).recent.map((r) => r.action)).toEqual(["LEAVE_APPROVE"]);
  });
});
