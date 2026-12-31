import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { BusinessError, db } from "./_base";
import { logAudit } from "./audit";

/**
 * The platform administrator inside a bureau (docs/plans/threeroots-production-mark.md, #429; option A, "switched off between uses").
 *
 * Only a SUPER_ADMIN may mark a company as a production company, the add-a-user screen offers no SUPER_ADMIN, and the seed puts the only one in the demo company, so a bureau's own company could never be
 * marked and the payroll gate on it (#423) applied to nobody. This service creates ONE SUPER_ADMIN inside a bureau and switches it on and off. It is used by the command-line tool in scripts/ ONLY: nothing in
 * the web app imports it (a unit test keeps it so).
 *
 * What it guarantees: it acts only inside a bureau, only one per bureau, only once the bureau's staff two-factor day is in force (so the person cannot use it before setting up two-factor); it is created
 * SWITCHED OFF with a random password nobody sees (the person sets their own through the existing "forgot password" link once it is switched on); every create, switch-on and switch-off is audited with
 * the operator's name and a written reason and with the NAMES of the fields only, never the email or name; switching off ends every session and voids a reset link that was not used.
 * Note what it creates: since 2026-12-31 a SUPER_ADMIN may run, approve, lock and pay payroll and open welfare cases, here and in the bureau's client companies. Keep it switched off between uses.
 */

/** A reason for the platform's widest role must be a real sentence, not "ok". */
export const PLATFORM_ADMIN_MIN_REASON = 20;

const base = z.object({
  bureauCode: z.string().trim().min(1, "Give the company code of the bureau."),
  operator: z.string().trim().min(1, "Give the operator's name: who is running this."),
  reason: z.string().trim().min(PLATFORM_ADMIN_MIN_REASON, `Give a reason of at least ${PLATFORM_ADMIN_MIN_REASON} characters.`),
});
const createSchema = base.extend({
  email: z.string().trim().email("That email address is not valid.").transform((s) => s.toLowerCase()),
  name: z.string().trim().min(1, "Give the person's name."),
});
const switchSchema = base.extend({
  email: z.string().trim().email("That email address is not valid.").transform((s) => s.toLowerCase()),
  active: z.boolean(),
});

const utcToday = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
};

const firstProblem = <T>(r: z.ZodSafeParseResult<T>): T => {
  if (!r.success) throw new BusinessError(r.error.issues[0]?.message ?? "The details are not valid.");
  return r.data;
};

/** Who is acting: the operator running the tool, recorded like the automation actor (`system:automation`), never as a signed-in user. */
const operatorCtx = (orgId: string, operator: string): Ctx => ({ userId: "operator:platform-admin-tool", orgId, role: "SUPER_ADMIN", name: `Operator: ${operator}`, email: "" });

async function bureauByCode(code: string) {
  const org = await db.organization.findUnique({ where: { code }, select: { id: true, isBureau: true, bureauOrganizationId: true, staffTwoFactorFrom: true } });
  if (!org) throw new BusinessError(`There is no company with the code ${code}.`);
  if (!org.isBureau) throw new BusinessError(`${code} is not a bureau. A platform administrator can exist only inside a payroll bureau.`);
  return org;
}

/** Creates the bureau's platform administrator: a SUPER_ADMIN, switched OFF, with a random password nobody sees. */
export async function createPlatformAdmin(raw: z.input<typeof createSchema>): Promise<{ userId: string; bureauId: string }> {
  const v = firstProblem(createSchema.safeParse(raw));
  const bureau = await bureauByCode(v.bureauCode);
  // two-factor before first use: the bureau's staff rule locks out anyone who has not enrolled, but only from its start day
  if (!bureau.staffTwoFactorFrom || bureau.staffTwoFactorFrom > utcToday())
    throw new BusinessError("This bureau's staff two-factor start day is not in force yet, so a platform administrator could be used without two-factor. Bring the start day forward first.");
  if (await db.user.findFirst({ where: { organizationId: bureau.id, role: "SUPER_ADMIN" }, select: { id: true } }))
    throw new BusinessError("This bureau already has a platform administrator. Switch it on or off instead.");
  if (await db.user.findUnique({ where: { email: v.email }, select: { id: true } })) throw new BusinessError("That email address is already in use.");

  // a random password that is never shown, stored or logged: the person sets their own through the forgot-password link
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("base64url"), 10);
  return db.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { organizationId: bureau.id, name: v.name, email: v.email, role: "SUPER_ADMIN", passwordHash, active: false } });
    await logAudit(operatorCtx(bureau.id, v.operator), { action: "PLATFORM_ADMIN_CREATED", entity: "User", entityId: u.id, newValue: { role: "SUPER_ADMIN", active: false, fields: ["name", "email", "role"] }, reason: v.reason }, tx);
    return { userId: u.id, bureauId: bureau.id };
  });
}

/** Switches the bureau's platform administrator on (needed to sign in or to reset the password) or off (ends every session and voids an unused reset link). */
export async function setPlatformAdminActive(raw: z.input<typeof switchSchema>): Promise<{ userId: string; active: boolean }> {
  const v = firstProblem(switchSchema.safeParse(raw));
  const bureau = await bureauByCode(v.bureauCode);
  const u = await db.user.findFirst({ where: { organizationId: bureau.id, role: "SUPER_ADMIN", email: v.email }, select: { id: true, active: true } });
  if (!u) throw new BusinessError(`${v.bureauCode} has no platform administrator with that email address.`);
  if (u.active === v.active) throw new BusinessError(`That platform administrator is already switched ${v.active ? "on" : "off"}.`);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: u.id }, data: v.active ? { active: true } : { active: false, sessionVersion: { increment: 1 } } });
    // a reset link that was issued while it was on must not outlive it
    if (!v.active) await tx.passwordResetToken.updateMany({ where: { userId: u.id, usedAt: null }, data: { usedAt: new Date() } });
    await logAudit(operatorCtx(bureau.id, v.operator), { action: v.active ? "PLATFORM_ADMIN_ACTIVATED" : "PLATFORM_ADMIN_DEACTIVATED", entity: "User", entityId: u.id, oldValue: { active: u.active }, newValue: { active: v.active }, reason: v.reason }, tx);
  });
  return { userId: u.id, active: v.active };
}
