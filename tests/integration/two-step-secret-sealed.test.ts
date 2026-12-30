import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import * as OTPAuth from "otpauth";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { beginTotpEnrollment, confirmTotpEnrollment, resetUserTwoFactor, verifyTotpLogin } from "@/server/services/security";
import { planSealing, sealCompany } from "@/server/services/backfill-sealed";
import { isolatedOrg, uid } from "../helpers";

/** docs/plans/two-step-secret-sealing.md: the authenticator secret is held sealed, like a bank account number, and sign-in works as before. */

async function person(orgId?: string): Promise<Ctx> {
  const org = orgId ?? (await isolatedOrg()).org.id;
  const u = await db.user.create({ data: { organizationId: org, email: `two.step.${uid()}${uid()}@secret.test`.toLowerCase(), name: "Two Step", role: "COMPANY_ADMIN", passwordHash: "x" } });
  return { userId: u.id, orgId: org, role: "COMPANY_ADMIN", name: u.name, email: u.email, employeeId: null };
}

/** What is really in the column, read past the app's own opening of sealed values. */
const stored = async (userId: string) => (await db.$queryRaw<{ totpSecret: string | null }[]>`SELECT "totpSecret" FROM "User" WHERE "id" = ${userId}`)[0]!.totpSecret!;
const codeFor = (secret: string) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

describe("the two-step secret", () => {
  it("is sealed where it is kept, and the code from the authenticator still works", async () => {
    const ctx = await person();
    const { secret } = await beginTotpEnrollment(ctx);
    const held = await stored(ctx.userId);
    expect(held.startsWith("enc:")).toBe(true);
    expect(held).not.toContain(secret);
    await confirmTotpEnrollment(ctx, codeFor(secret));
    expect(await verifyTotpLogin(ctx.userId, codeFor(secret))).toBe(true);
  });

  // guard: true before the change too, and must stay true
  it("still accepts a secret written before sealing", async () => {
    const ctx = await person();
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    await db.$executeRaw`UPDATE "User" SET "totpSecret" = ${secret}, "totpEnabled" = true WHERE "id" = ${ctx.userId}`;
    expect(await verifyTotpLogin(ctx.userId, codeFor(secret))).toBe(true);
  });

  it("cannot be moved to another person, even in the same company", async () => {
    const a = await person();
    const b = await person(a.orgId);
    await beginTotpEnrollment(b);
    const { secret } = await beginTotpEnrollment(a);
    await db.$executeRaw`UPDATE "User" SET "totpSecret" = ${await stored(a.userId)}, "totpEnabled" = true WHERE "id" = ${b.userId}`;
    await expect(verifyTotpLogin(b.userId, codeFor(secret))).rejects.toThrow(/could not be opened/);
  });

  it("written before sealing is sealed by the sealing script", async () => {
    const ctx = await person();
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    await db.$executeRaw`UPDATE "User" SET "totpSecret" = ${secret}, "totpEnabled" = true WHERE "id" = ${ctx.userId}`;
    expect((await planSealing(ctx.orgId)).counts).toContainEqual({ table: "User", column: "totpSecret", plain: 1 });
    await sealCompany(ctx.orgId);
    expect((await stored(ctx.userId)).startsWith("enc:")).toBe(true);
    expect(await verifyTotpLogin(ctx.userId, codeFor(secret))).toBe(true);
  });

  it("can still be cleared by an administrator when it cannot be opened", async () => {
    const a = await person();
    const admin = await person();
    await beginTotpEnrollment(a);
    const other = await person();
    await beginTotpEnrollment(other);
    await db.$executeRaw`UPDATE "User" SET "totpSecret" = ${await stored(other.userId)}, "totpEnabled" = true, "organizationId" = ${admin.orgId} WHERE "id" = ${a.userId}`;
    await resetUserTwoFactor(admin, a.userId, "Lost the phone; identity checked in person");
    expect((await db.$queryRaw<{ totpSecret: string | null }[]>`SELECT "totpSecret" FROM "User" WHERE "id" = ${a.userId}`)[0]!.totpSecret).toBeNull();
  });
});
