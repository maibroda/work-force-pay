import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { currentOwner, designateOwner, revokeOwnership, transferOwnership } from "@/server/services/tenant-owner";
import { payrollControlStaff } from "@/server/services/payroll-staff";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll governance step 3a: the Tenant Owner. A designation (not a role): one named, active Company Administrator per company, who is the person that may later request the
 * sole-operator exception. Designating, transferring and revoking need explicit confirmation and are audited; the history is kept. Being the owner grants NO payroll right.
 * Every person and company here is invented.
 */
async function person(orgId: string, role: Ctx["role"], label: string, extra: { active?: boolean } = {}) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@owner.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", ...extra } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

async function world() {
  const t = await isolatedOrg();
  const adminA = await person(t.org.id, "COMPANY_ADMIN", "adminA");
  const adminB = await person(t.org.id, "COMPANY_ADMIN", "adminB");
  const payroll = await person(t.org.id, "PAYROLL_ADMIN", "payroll");
  const hr = await person(t.org.id, "HR_ADMIN", "hr");
  const platform: Ctx = { ...t.ctx("SUPER_ADMIN", null, 1), orgId: t.org.id };
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action }, orderBy: { createdAt: "asc" } });
  return { t, adminA, adminB, payroll, hr, platform, audit };
}

describe("the permission to manage the Tenant Owner", () => {
  it("is held by the Company Administrator and the platform administrator, and by nobody else", () => {
    const holders = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => can(r, "tenant.owner.manage")).sort();
    expect(holders).toEqual(["COMPANY_ADMIN", "SUPER_ADMIN"]);
  });
});

describe("designating the Tenant Owner", () => {
  it("names one active Company Administrator, records who did it and when, and writes an audit entry", async () => {
    const w = await world();
    expect((await currentOwner(w.t.org.id)).status).toBe("NONE");
    await designateOwner(w.adminA, w.adminA.userId, true);
    const o = await currentOwner(w.t.org.id);
    expect(o.status).toBe("OK");
    expect(o.owner?.userId).toBe(w.adminA.userId);
    const row = await db.tenantOwnerDesignation.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    expect(row).toMatchObject({ userId: w.adminA.userId, designatedByUserId: w.adminA.userId, current: true });
    expect(row.designatedAt).toBeInstanceOf(Date);
    expect(await w.audit("TENANT_OWNER_DESIGNATED")).toHaveLength(1);
  });

  it("needs explicit confirmation", async () => {
    const w = await world();
    await expect(designateOwner(w.adminA, w.adminA.userId, false)).rejects.toThrow(/confirm/i);
    expect((await currentOwner(w.t.org.id)).status).toBe("NONE");
  });

  it("is refused for anyone who is not an active Company Administrator of this company", async () => {
    const w = await world();
    const off = await person(w.t.org.id, "COMPANY_ADMIN", "off", { active: false });
    const other = await isolatedOrg();
    const stranger = await person(other.org.id, "COMPANY_ADMIN", "stranger");
    for (const who of [w.payroll.userId, w.hr.userId, off.userId, stranger.userId, "no-such-user"]) {
      await expect(designateOwner(w.adminA, who, true), who).rejects.toThrow();
    }
    expect((await currentOwner(w.t.org.id)).status).toBe("NONE");
  });

  it("is refused for people without the permission", async () => {
    const w = await world();
    await expect(designateOwner(w.hr, w.adminA.userId, true)).rejects.toThrow();
    await expect(designateOwner(w.payroll, w.adminA.userId, true)).rejects.toThrow();
  });

  it("allows one owner at a time: a second designation is refused while the owner is in place, and the database refuses two current owners", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await expect(designateOwner(w.adminB, w.adminB.userId, true)).rejects.toThrow(/already has an owner/i);
    await expect(db.tenantOwnerDesignation.create({ data: { organizationId: w.t.org.id, userId: w.adminB.userId, current: true, designatedBy: "x", designatedByUserId: "x", confirmation: "x" } })).rejects.toThrow();
  });

  it("grants no payroll right: the count of people who can run payroll does not change", async () => {
    const w = await world();
    const before = (await payrollControlStaff(w.t.org.id)).map((s) => s.id).sort();
    await designateOwner(w.adminA, w.adminA.userId, true);
    expect((await payrollControlStaff(w.t.org.id)).map((s) => s.id).sort()).toEqual(before);
    expect(can("COMPANY_ADMIN", "payroll.review")).toBe(false); // an administrator, owner or not, holds no review right
  });
});

describe("transferring and revoking ownership", () => {
  it("lets the owner hand over to another active Company Administrator, with a reason and confirmation, keeping the history", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await expect(transferOwnership(w.adminA, w.adminB.userId, false, "Handing over")).rejects.toThrow(/confirm/i);
    await expect(transferOwnership(w.adminA, w.adminB.userId, true, "  ")).rejects.toThrow(/reason/i);
    await transferOwnership(w.adminA, w.adminB.userId, true, "Handing over after the founder retires");
    expect((await currentOwner(w.t.org.id)).owner?.userId).toBe(w.adminB.userId);
    const rows = await db.tenantOwnerDesignation.findMany({ where: { organizationId: w.t.org.id }, orderBy: { designatedAt: "asc" } });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ userId: w.adminA.userId, current: null, endKind: "TRANSFERRED", endedByUserId: w.adminA.userId, endReason: "Handing over after the founder retires" });
    expect(rows[0].endedAt).toBeInstanceOf(Date);
    expect(rows[1]).toMatchObject({ userId: w.adminB.userId, current: true });
    expect(await w.audit("TENANT_OWNER_TRANSFERRED")).toHaveLength(1);
  });

  it("is refused for a Company Administrator who is not the owner, but open to the platform administrator", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await expect(transferOwnership(w.adminB, w.adminB.userId, true, "Taking over")).rejects.toThrow(/owner/i);
    expect((await currentOwner(w.t.org.id)).owner?.userId).toBe(w.adminA.userId);
    await transferOwnership(w.platform, w.adminB.userId, true, "Owner unreachable, confirmed by the company in writing");
    expect((await currentOwner(w.t.org.id)).owner?.userId).toBe(w.adminB.userId);
  });

  it("cannot hand over to someone who is not an active Company Administrator, or to the owner again", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await expect(transferOwnership(w.adminA, w.payroll.userId, true, "No")).rejects.toThrow();
    await expect(transferOwnership(w.adminA, w.adminA.userId, true, "Same person")).rejects.toThrow();
  });

  it("can be revoked by the owner or the platform administrator, with a reason, and leaves the company without an owner", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await expect(revokeOwnership(w.adminB, "Not mine to revoke")).rejects.toThrow(/owner/i);
    await expect(revokeOwnership(w.adminA, " ")).rejects.toThrow(/reason/i);
    await revokeOwnership(w.adminA, "Stepping down");
    expect((await currentOwner(w.t.org.id)).status).toBe("NONE");
    const row = await db.tenantOwnerDesignation.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    expect(row).toMatchObject({ current: null, endKind: "REVOKED", endReason: "Stepping down" });
    expect(await w.audit("TENANT_OWNER_REVOKED")).toHaveLength(1);
  });
});

describe("an owner who loses access", () => {
  it("is flagged as needing reassignment as soon as they are switched off, and another Company Administrator may then designate a new owner", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await db.user.update({ where: { id: w.adminA.userId }, data: { active: false } });
    const o = await currentOwner(w.t.org.id);
    expect(o.status).toBe("NEEDS_REASSIGNING");
    await designateOwner(w.adminB, w.adminB.userId, true);
    expect((await currentOwner(w.t.org.id)).owner?.userId).toBe(w.adminB.userId);
    const old = await db.tenantOwnerDesignation.findFirstOrThrow({ where: { organizationId: w.t.org.id, userId: w.adminA.userId } });
    expect(old).toMatchObject({ current: null, endKind: "REASSIGNED" });
  });

  it("is flagged too when their access has ended, and not before", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    await db.user.update({ where: { id: w.adminA.userId }, data: { accessEndsOn: new Date("2099-01-01T00:00:00Z") } });
    expect((await currentOwner(w.t.org.id)).status).toBe("OK");
    await db.user.update({ where: { id: w.adminA.userId }, data: { accessEndsOn: new Date("2020-01-01T00:00:00Z") } });
    expect((await currentOwner(w.t.org.id)).status).toBe("NEEDS_REASSIGNING");
  });
});

describe("one company's owner is never another's", () => {
  it("keeps designations apart", async () => {
    const a = await world();
    const b = await world();
    await designateOwner(a.adminA, a.adminA.userId, true);
    expect((await currentOwner(b.t.org.id)).status).toBe("NONE");
    await designateOwner(b.adminA, b.adminA.userId, true);
    expect((await currentOwner(a.t.org.id)).owner?.userId).toBe(a.adminA.userId);
    expect((await currentOwner(b.t.org.id)).owner?.userId).toBe(b.adminA.userId);
  });
});

describe("the history of ownership", () => {
  it("cannot be deleted, and who was designated, by whom and when cannot be rewritten; an ended period cannot change again", async () => {
    const w = await world();
    await designateOwner(w.adminA, w.adminA.userId, true);
    const row = await db.tenantOwnerDesignation.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    await expect(db.tenantOwnerDesignation.delete({ where: { id: row.id } })).rejects.toThrow(/cannot be removed/i);
    await expect(db.tenantOwnerDesignation.update({ where: { id: row.id }, data: { userId: w.adminB.userId } })).rejects.toThrow(/cannot be changed/i);
    await expect(db.tenantOwnerDesignation.update({ where: { id: row.id }, data: { designatedBy: "Someone else" } })).rejects.toThrow(/cannot be changed/i);
    await revokeOwnership(w.adminA, "Stepping down");
    await expect(db.tenantOwnerDesignation.update({ where: { id: row.id }, data: { endReason: "A different story" } })).rejects.toThrow(/ended/i);
    expect((await db.tenantOwnerDesignation.findUniqueOrThrow({ where: { id: row.id } })).endReason).toBe("Stepping down");
  });
});
