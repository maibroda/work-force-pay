/**
 * The platform administrator inside a bureau (docs/plans/threeroots-production-mark.md, #429; the founder chose option A, "switched off between uses", and said "Yes, go" on 2026-12-22).
 * Only a SUPER_ADMIN may mark a company as production, and the app offers no way to create one, so ThreeRoots' own company could never be marked. This service (used by a command-line tool, never by
 * the web app) creates ONE SUPER_ADMIN inside a bureau and switches it on and off. Everything runs in the test's OWN companies and with invented people and addresses.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { createPlatformAdmin, setPlatformAdminActive } from "@/server/services/platform-admin";
import { setProductionFlag } from "@/server/services/policy-activation";
import { statutoryVerification } from "@/server/services/statutory-verification";
import { createUser } from "@/server/services/users";
import { isolatedOrg, uid } from "../helpers";

const day = (offset: number) => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + offset));
};
const REASON = "Needed to mark the bureau's own company as a production company before its first real payroll.";
const mail = () => `pa.${uid()}${uid()}@bog.test`;

/** A bureau whose staff two-factor start day is already in force (the normal state). */
async function bureau(opts: { staffTwoFactorFrom?: Date | null } = {}) {
  const t = await isolatedOrg();
  const from = opts.staffTwoFactorFrom === undefined ? day(-1) : opts.staffTwoFactorFrom;
  await db.organization.update({ where: { id: t.org.id }, data: { isBureau: true, staffTwoFactorFrom: from } });
  return { id: t.org.id, code: t.org.code, ctx: t.ctx };
}
const input = (b: { code: string }, over: Record<string, unknown> = {}) => ({ bureauCode: b.code, email: mail(), name: "Invented Platform Person", operator: "Test Operator", reason: REASON, ...over });
const created = async (b: { code: string }, over: Record<string, unknown> = {}) => {
  const i = input(b, over);
  const r = await createPlatformAdmin(i as never);
  return { ...r, email: i.email as string };
};
const audit = (orgId: string, action: string) => db.auditLog.findMany({ where: { organizationId: orgId, action }, orderBy: { createdAt: "asc" } });

describe("creating the platform administrator inside a bureau", () => {
  it("creates one SUPER_ADMIN in that bureau, switched OFF, with a password nobody knows", async () => {
    const b = await bureau();
    const r = await created(b);
    const u = await db.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(u).toMatchObject({ organizationId: b.id, role: "SUPER_ADMIN", active: false });
    expect(u.passwordHash).toMatch(/^\$2[aby]\$/);
    // the result carries no password, and two creations never share a hash
    expect(JSON.stringify(r)).not.toMatch(/password/i);
    const r2 = await created(await bureau());
    const u2 = await db.user.findUniqueOrThrow({ where: { id: r2.userId } });
    expect(u2.passwordHash).not.toBe(u.passwordHash);
  });

  it("cannot sign in to anything until two-factor is set up (the bureau's staff rule covers it)", async () => {
    const b = await bureau();
    const r = await created(b);
    const who = { userId: r.userId, orgId: b.id, role: "SUPER_ADMIN" };
    expect((await twoFactorStateFor(who)).state).toBe("BLOCKED");
    await db.user.update({ where: { id: r.userId }, data: { totpEnabled: true } });
    expect((await twoFactorStateFor(who)).state).toBe("ENROLLED");
  });

  it("writes one audit entry that names the fields and the operator, never the person's email or name", async () => {
    const b = await bureau();
    const i = input(b, { email: "never.in.the.log@bog.test", name: "Never In The Log" });
    const r = await createPlatformAdmin(i as never);
    const log = await audit(b.id, "PLATFORM_ADMIN_CREATED");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ entity: "User", entityId: r.userId, reason: REASON });
    expect(log[0].userName).toContain("Test Operator");
    const text = JSON.stringify(log[0]);
    expect(text).not.toContain("never.in.the.log");
    expect(text).not.toContain("Never In The Log");
    expect(text).not.toMatch(/password|hash/i);
  });

  it.each([
    ["a company that is not a bureau", async () => ({ code: (await isolatedOrg()).org.code }), /not a bureau/i],
    ["a client of a bureau", async () => {
      const bu = await bureau();
      const c = await isolatedOrg();
      await db.organization.update({ where: { id: c.org.id }, data: { bureauOrganizationId: bu.id } });
      return { code: c.org.code };
    }, /not a bureau/i],
    ["a company code that does not exist", async () => ({ code: `NOPE${uid()}` }), /no company/i],
    ["a bureau with no staff two-factor start day", async () => bureau({ staffTwoFactorFrom: null }), /two-factor/i],
    ["a bureau whose staff two-factor start day is still in the future", async () => bureau({ staffTwoFactorFrom: day(30) }), /two-factor/i],
  ])("refuses %s", async (_n, make, message) => {
    const b = await make();
    const before = await db.user.count({ where: { role: "SUPER_ADMIN" } });
    await expect(createPlatformAdmin(input(b) as never)).rejects.toThrow(message);
    expect(await db.user.count({ where: { role: "SUPER_ADMIN" } })).toBe(before);
  });

  it("refuses a second platform administrator in the same bureau, and an email that is already in use", async () => {
    const b = await bureau();
    const first = await created(b);
    await expect(createPlatformAdmin(input(b) as never)).rejects.toThrow(/already has a platform administrator/i);
    const other = await bureau();
    await expect(createPlatformAdmin(input(other, { email: first.email }) as never)).rejects.toThrow(/already in use/i);
    expect(await db.user.count({ where: { organizationId: other.id } })).toBe(0);
  });

  it("refuses a missing operator, a missing reason and an invalid email", async () => {
    const b = await bureau();
    await expect(createPlatformAdmin(input(b, { operator: " " }) as never)).rejects.toThrow(/operator/i);
    await expect(createPlatformAdmin(input(b, { reason: "short" }) as never)).rejects.toThrow(/reason/i);
    await expect(createPlatformAdmin(input(b, { email: "not-an-email" }) as never)).rejects.toThrow(/email/i);
    expect(await db.user.count({ where: { organizationId: b.id } })).toBe(0);
  });

  it("stays closed to the web app: the add-a-user screen still cannot create a SUPER_ADMIN", async () => {
    const b = await bureau();
    const admin = { ...b.ctx("COMPANY_ADMIN") } as Ctx;
    await db.user.create({ data: { id: admin.userId, organizationId: b.id, email: admin.email, name: admin.name, role: "COMPANY_ADMIN", passwordHash: "x" } });
    await expect(createUser(admin, { name: "Sneaky", email: mail(), role: "SUPER_ADMIN", password: "Passw0rd!x" } as never)).rejects.toThrow();
    expect(await db.user.count({ where: { organizationId: b.id, role: "SUPER_ADMIN" } })).toBe(0);
  });
});

describe("switching it on and off", () => {
  it("switches ON with a reason, audited, and refuses a second switch-on", async () => {
    const b = await bureau();
    const r = await created(b);
    await setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: true, operator: "Test Operator", reason: REASON });
    expect((await db.user.findUniqueOrThrow({ where: { id: r.userId } })).active).toBe(true);
    const log = await audit(b.id, "PLATFORM_ADMIN_ACTIVATED");
    expect(log).toHaveLength(1);
    expect(log[0].reason).toBe(REASON);
    expect(JSON.stringify(log[0])).not.toContain(r.email);
    await expect(setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: true, operator: "Test Operator", reason: REASON })).rejects.toThrow(/already switched on/i);
    await expect(setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: false, operator: "Test Operator", reason: "x" })).rejects.toThrow(/reason/i);
  });

  it("switches OFF: ends every session, voids a reset link that was not used, audits it, and refuses a second switch-off", async () => {
    const b = await bureau();
    const r = await created(b);
    await setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: true, operator: "Test Operator", reason: REASON });
    const before = await db.user.findUniqueOrThrow({ where: { id: r.userId } });
    const token = await db.passwordResetToken.create({ data: { organizationId: b.id, userId: r.userId, tokenHash: `h-${uid()}${uid()}`, expiresAt: new Date(Date.now() + 3_600_000) } });
    await setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: false, operator: "Test Operator", reason: REASON });
    const after = await db.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(after.active).toBe(false);
    expect(after.sessionVersion).toBeGreaterThan(before.sessionVersion);
    expect((await db.passwordResetToken.findUniqueOrThrow({ where: { id: token.id } })).usedAt).not.toBeNull();
    expect(await audit(b.id, "PLATFORM_ADMIN_DEACTIVATED")).toHaveLength(1);
    await expect(setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: false, operator: "Test Operator", reason: REASON })).rejects.toThrow(/already switched off/i);
  });

  it("acts only on the named bureau: another bureau's administrator, and the wrong bureau for an email, are untouched", async () => {
    const a = await bureau();
    const c = await bureau();
    const ra = await created(a);
    const rc = await created(c);
    await setPlatformAdminActive({ bureauCode: a.code, email: ra.email, active: true, operator: "Test Operator", reason: REASON });
    expect((await db.user.findUniqueOrThrow({ where: { id: rc.userId } })).active).toBe(false);
    expect(await audit(c.id, "PLATFORM_ADMIN_ACTIVATED")).toHaveLength(0);
    await expect(setPlatformAdminActive({ bureauCode: c.code, email: ra.email, active: true, operator: "Test Operator", reason: REASON })).rejects.toThrow(/no platform administrator/i);
    expect((await db.user.findUniqueOrThrow({ where: { id: rc.userId } })).active).toBe(false);
  });

  it("refuses to switch on anyone who is not a SUPER_ADMIN of that bureau (an ordinary user is never touched)", async () => {
    const b = await bureau();
    const u = await db.user.create({ data: { organizationId: b.id, email: mail(), name: "Ordinary", role: "COMPANY_ADMIN", passwordHash: "x", active: false } });
    await expect(setPlatformAdminActive({ bureauCode: b.code, email: u.email, active: true, operator: "Test Operator", reason: REASON })).rejects.toThrow(/no platform administrator/i);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).active).toBe(false);
  });
});

describe("what it is for", () => {
  it("lets the switched-on administrator mark the bureau's own company as production, which turns the payroll gate on (#423)", async () => {
    const b = await bureau();
    const r = await created(b);
    await setPlatformAdminActive({ bureauCode: b.code, email: r.email, active: true, operator: "Test Operator", reason: REASON });
    const ctx: Ctx = { userId: r.userId, orgId: b.id, role: "SUPER_ADMIN", name: "Invented Platform Person", email: r.email };
    expect((await statutoryVerification(db, b.id, day(0))).gated).toBe(false);
    await setProductionFlag(ctx, true, REASON);
    expect((await db.organization.findUniqueOrThrow({ where: { id: b.id } })).isProduction).toBe(true);
    expect((await statutoryVerification(db, b.id, day(0))).gated).toBe(true);
    // since the founder's decision of 2026-12-31 it also holds the payroll rights
    for (const p of ["payroll.run", "payroll.approve", "payroll.lock", "payment.manage"] as const) expect(can("SUPER_ADMIN", p), p).toBe(true);
  });
});
