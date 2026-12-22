import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import bcrypt from "bcryptjs";
import * as OTPAuth from "otpauth";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { sendEmail } from "@/lib/email";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { sendTestEmail } from "@/server/services/launch-readiness";
import { inviteClientUser } from "@/server/services/portal";
import { beginTotpEnrollment, confirmTotpEnrollment, resetUserTwoFactor } from "@/server/services/security";
import { createUser } from "@/server/services/users";
import { isolatedOrg, uid } from "../helpers";

/**
 * The audit log is append-only and sealed, so it must never hold a person's own details, only the names of what changed
 * (docs/plans/audit-no-user-email.md, founder rule of 2026-11-19). Each case uses a distinctive synthetic address and
 * checks that it appears nowhere in the stored entry, while the entry still says what happened.
 */

const mail = vi.mocked(sendEmail);
beforeEach(() => mail.mockClear());

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@audit.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: await bcrypt.hash("Password123!", 4) } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** The whole stored entry except the acting person's name column: everything that could carry a target's address. */
async function stored(orgId: string, action: string, entityId?: string) {
  const row = await db.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action, ...(entityId ? { entityId } : {}) }, orderBy: { createdAt: "desc" } });
  return { row, text: JSON.stringify({ o: row.oldValue, n: row.newValue, r: row.reason, m: row.metadata, e: row.entityId }).toLowerCase() };
}

const secret = () => `never.in.the.log.${uid()}${uid()}@secret.test`;

describe("the audit log keeps no email address of a person", () => {
  it("add a user: the entry has the role and the field names, not the address", async () => {
    const t = await isolatedOrg();
    const admin = await person(t.org.id, "COMPANY_ADMIN", "admin");
    const email = secret();
    const u = await createUser(admin, { name: "Audit Test Person", email, role: "HR_ADMIN", password: "Password123!" });
    const { row, text } = await stored(t.org.id, "USER_CREATE", u.id);
    expect(text).not.toContain(email.toLowerCase());
    expect(text).not.toContain("never.in.the.log");
    expect(row.newValue).toMatchObject({ role: "HR_ADMIN", fields: ["name", "email", "role"] });
  });

  it("invite a client user: the entry has the role and the field names, not the address", async () => {
    const t = await isolatedOrg();
    const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
    await enableBureau(founder);
    const { client } = await onboardClient(founder, { name: "Acme Ltd", code: `P${uid()}`, package: "ENTERPRISE", startDate: "2026-01-01", termMonths: 12 } as never);
    const admin: Ctx = { ...founder, orgId: client.id, homeOrgId: t.org.id };
    const email = secret();
    const u = await inviteClientUser(admin, { name: "Audit Test Client", email, role: "CLIENT_HR" });
    const { row, text } = await stored(client.id, "CLIENT_USER_INVITE", u.id);
    expect(text).not.toContain(email.toLowerCase());
    expect(text).not.toContain("never.in.the.log");
    expect(row.newValue).toMatchObject({ role: "CLIENT_HR", fields: ["name", "email", "role"] });
  });

  it("remove someone's two-factor: the entry keeps the reason and says what was cleared, not the address", async () => {
    const t = await isolatedOrg();
    await db.hrPolicy.upsert({ where: { organizationId: t.org.id }, update: {}, create: { organizationId: t.org.id } });
    const admin = await person(t.org.id, "COMPANY_ADMIN", "admin");
    const target = await person(t.org.id, "HR_ADMIN", "target");
    const { secret: totp } = await beginTotpEnrollment(target);
    await confirmTotpEnrollment(target, new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(totp) }).generate());
    await resetUserTwoFactor(admin, target.userId, "Lost phone and backup codes; confirmed by phone call to their manager.");
    const { row, text } = await stored(t.org.id, "TWO_FACTOR_RESET", target.userId);
    expect(text).not.toContain(target.email.toLowerCase());
    expect(text).not.toContain("@audit.test");
    expect(row.reason).toMatch(/Lost phone/);
    expect(row.newValue).toMatchObject({ fields: ["totpEnabled", "totpSecret", "backupCodes"] });
  });

  it("the launch checklist test email: the entry says whether email is live, not where it went", async () => {
    const t = await isolatedOrg();
    const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
    await enableBureau(founder);
    const r = await sendTestEmail(founder);
    expect(r.to).toBe(founder.email); // the caller is still told where it went
    expect(mail).toHaveBeenCalledTimes(1);
    const { row, text } = await stored(t.org.id, "LAUNCH_TEST_EMAIL");
    expect(text).not.toContain(founder.email.toLowerCase());
    expect(text).not.toContain("@audit.test");
    expect(row.newValue).toEqual({ live: r.live });
  });
});
