import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { markNotificationsRead, notificationCounts, notificationList } from "@/server/services/approval-history";
import { isolatedOrg, uid } from "../helpers";

/** docs/plans/admin-approvals-steps-2-5.md, step 2: what has been waiting for a person is kept, shown as new until they mark it read, and stays in their history once dealt with. Invented data only. */

async function actor(orgId: string, role: Ctx["role"]): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `hist.${uid()}${uid()}@history.test`.toLowerCase(), name: `History ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function world() {
  const t = await isolatedOrg();
  const orgId = t.org.id;
  const admin = await actor(orgId, "COMPANY_ADMIN");
  const maker = await actor(orgId, "HR_ADMIN");
  const person = await db.employee.create({ data: { organizationId: orgId, employeeNumber: `NH-${uid()}`, firstName: "Ivy", lastName: "Zzqhidden", employmentDate: new Date("2020-01-06T00:00:00Z"), categoryId: t.guardId } });
  const raise = () =>
    db.dataAccessRequest.create({ data: { organizationId: orgId, requestNumber: `DA${uid()}`, employeeId: person.id, requesterName: "Zzqhidden Person", receivedOn: new Date("2079-01-01T00:00:00Z"), dueOn: new Date("2079-02-01T00:00:00Z"), createdBy: maker.name } });
  return { orgId, admin, maker, raise };
}
const rows = (userId: string) => db.approvalNotification.findMany({ where: { userId }, orderBy: { firstSeenAt: "asc" } });

describe("notification history", () => {
  it("keeps one entry for an item however often it is counted, new until marked read", async () => {
    const w = await world();
    await w.raise();
    expect(await notificationCounts(w.admin)).toEqual({ total: 1, unread: 1 });
    expect(await notificationCounts(w.admin)).toEqual({ total: 1, unread: 1 });
    expect(await rows(w.admin.userId)).toHaveLength(1);
    const list = await notificationList(w.admin);
    expect(list.entries.map((e) => e.unread)).toEqual([true]);
    await markNotificationsRead(w.admin);
    expect(await notificationCounts(w.admin)).toEqual({ total: 1, unread: 0 });
    expect((await notificationList(w.admin)).entries.map((e) => e.unread)).toEqual([false]);
  });

  it("moves an item that has been dealt with to the history, and shows it as new again if it comes back, keeping the earlier entry", async () => {
    const w = await world();
    const r = await w.raise();
    await notificationCounts(w.admin);
    await markNotificationsRead(w.admin);
    await db.dataAccessRequest.update({ where: { id: r.id }, data: { status: "FULFILLED" } });
    expect(await notificationCounts(w.admin)).toEqual({ total: 0, unread: 0 });
    const list = await notificationList(w.admin);
    expect(list.entries).toEqual([]);
    expect(list.earlier).toHaveLength(1);
    expect(list.earlier[0]).toMatchObject({ title: "Data access request" });
    await db.dataAccessRequest.update({ where: { id: r.id }, data: { status: "OPEN" } });
    expect(await notificationCounts(w.admin)).toEqual({ total: 1, unread: 1 });
    expect(await rows(w.admin.userId)).toHaveLength(2);
    expect((await notificationList(w.admin)).earlier).toHaveLength(1);
  });

  it("does not make a second entry when two checks arrive together", async () => {
    const w = await world();
    await w.raise();
    await Promise.all([notificationCounts(w.admin), notificationCounts(w.admin), notificationCounts(w.admin)]);
    expect(await rows(w.admin.userId)).toHaveLength(1);
  });

  it("holds no name, and each person and company keeps their own", async () => {
    const w = await world();
    const other = await world();
    await w.raise();
    await notificationCounts(w.admin);
    await notificationCounts(other.admin);
    expect(await rows(other.admin.userId)).toEqual([]);
    await markNotificationsRead(other.admin);
    expect((await rows(w.admin.userId))[0]!.readAt).toBeNull();
    expect(JSON.stringify(await rows(w.admin.userId))).not.toContain("Zzqhidden");
  });
});
