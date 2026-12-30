import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { applyForLeave, decideLeave, leaveOverrides } from "@/server/services/leave";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/admin-approvals-steps-2-5.md, step 5 (leave only): a site's supervisor decides leave for their guards. A company administrator may decide it instead, only with a reason of at least
 * 20 characters, and the audit log says whose decision it was. Never their own leave. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const WHY = "The supervisor is away until the end of the month";

async function actor(orgId: string, role: Ctx["role"]): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `override.${uid()}${uid()}@override.test`.toLowerCase(), name: `Override ${role} ${uid()}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

let w: Awaited<ReturnType<typeof world>>;
async function world() {
  const t = await isolatedOrg();
  const orgId = t.org.id;
  const admin = await actor(orgId, "COMPANY_ADMIN");
  const hr = await actor(orgId, "HR_ADMIN");
  const supervisor = await actor(orgId, "SUPERVISOR");
  const client = await db.client.create({ data: { organizationId: orgId, code: `C${uid()}`, name: "Override Client" } });
  const contract = await db.contract.create({ data: { organizationId: orgId, clientId: client.id, contractNumber: `CT${uid()}`, name: "Override Contract", startDate: day("2025-01-01") } });
  const site = (supervisorId: string | null) => db.beat.create({ data: { organizationId: orgId, clientId: client.id, contractId: contract.id, code: `B${uid()}`, name: "Override Site", supervisorId } });
  const supervised = await site(supervisor.userId);
  const open = await site(null);
  let week = 0;
  /** A pending request, entered by HR, for a new guard on the given site. */
  const request = async (beatId: string, by: Ctx = hr) => {
    const e = await db.employee.create({ data: { organizationId: orgId, employeeNumber: `OR-${uid()}`, firstName: "Ivy", lastName: "Guard", employmentDate: new Date(Date.now() - 2 * 365 * 86_400_000), categoryId: t.guardId, currentBeatId: beatId } });
    const monday = new Date(Date.now() + (60 + 7 * ++week) * 86_400_000);
    while (monday.getUTCDay() !== 1) monday.setUTCDate(monday.getUTCDate() + 1);
    const start = monday.toISOString().slice(0, 10);
    return applyForLeave(by, { employeeId: e.id, startDate: start, endDate: start, reason: "Synthetic test leave" });
  };
  return { orgId, admin, hr, supervisor, supervised, open, request };
}
beforeAll(async () => {
  w = await world();
}, 120_000);

const status = async (id: string) => (await db.leaveRequest.findUniqueOrThrow({ where: { id } })).status;
const audit = (id: string, action: string) => db.auditLog.findFirstOrThrow({ where: { entity: "LeaveRequest", entityId: id, action } });

describe("a company administrator deciding leave that is a supervisor's", () => {
  it("is refused without a reason of at least 20 characters, approving or rejecting", async () => {
    const r = await w.request(w.supervised.id);
    await expect(decideLeave(w.admin, r.id, "APPROVED")).rejects.toThrow(/supervises this site/);
    await expect(decideLeave(w.admin, r.id, "APPROVED", undefined, { reason: "too short" })).rejects.toThrow(/20 characters/);
    await expect(decideLeave(w.admin, r.id, "REJECTED", "Wrong week")).rejects.toThrow(/20 characters/);
    expect(await status(r.id)).toBe("PENDING");
  });

  it("is done with one, and the audit log says who, whose decision it was, who entered it, and what changed", async () => {
    const r = await w.request(w.supervised.id);
    await decideLeave(w.admin, r.id, "APPROVED", undefined, { reason: WHY });
    const a = await audit(r.id, "LEAVE_APPROVED");
    expect(a).toMatchObject({ userId: w.admin.userId, reason: WHY });
    expect(a.newValue).toMatchObject({ override: true, assignedApprover: w.supervisor.name, initiator: w.hr.name, statusBefore: "PENDING", statusAfter: "APPROVED" });

    const no = await w.request(w.supervised.id);
    await decideLeave(w.admin, no.id, "REJECTED", WHY);
    expect((await audit(no.id, "LEAVE_REJECTED")).newValue).toMatchObject({ override: true, statusAfter: "REJECTED" });
  });

  it("changes nothing for the supervisor, for HR, or where the site has no supervisor", async () => {
    const a = await w.request(w.supervised.id);
    await decideLeave(w.supervisor, a.id, "APPROVED");
    const b = await w.request(w.supervised.id, w.admin);
    await decideLeave(w.supervisor, b.id, "APPROVED");
    const c = await w.request(w.supervised.id);
    const second = await actor(w.orgId, "HR_ADMIN");
    await decideLeave(second, c.id, "APPROVED");
    const d = await w.request(w.open.id);
    await decideLeave(w.admin, d.id, "APPROVED");
    for (const r of [a, b, c, d]) expect((await audit(r.id, "LEAVE_APPROVED")).newValue).not.toHaveProperty("override");
  });

  it("never lets them approve what they entered, reason or not", async () => {
    const r = await w.request(w.supervised.id, w.admin);
    await expect(decideLeave(w.admin, r.id, "APPROVED", undefined, { reason: WHY })).rejects.toThrow(/different person/i);
  });

  it("tells the screen which rows need the reason, and whose they are", async () => {
    const mine = await w.request(w.supervised.id);
    const free = await w.request(w.open.id);
    const rows = [mine, free].map((r) => ({ id: r.id, requestedBy: r.requestedBy, requestedByUserId: r.requestedByUserId, employeeId: r.employeeId }));
    expect(await leaveOverrides(w.admin, rows)).toEqual(new Map([[mine.id, w.supervisor.name]]));
    expect((await leaveOverrides(w.supervisor, rows)).size).toBe(0);
  });
});
