import type { Ctx } from "@/lib/auth/context";
import { sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { AREA_LABELS, grantWindow, isLive, requestProblems, type SupportArea } from "@/lib/support-access";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";

/**
 * Break-glass support access (payroll controls P3; docs/plans/payroll-controls-p3-break-glass-design.md; founder decisions 2026-12-11 and 2026-12-12).
 *
 * A platform administrator asks, in writing, to look at ONE company's records, read only, in named areas, for 1 to 24 hours. That company's Company Administrator says yes or no (a Company
 * Administrator who is the company's only payroll person may). While the grant is live the person works in the company as a SUPPORT SESSION: the central permission check allows only the
 * granted areas' view rights (src/lib/support-access.ts, canCtx), so nothing can be written, reviewed, approved, locked, paid, reconciled, revealed or downloaded. Every step is in the
 * company's audit log and every page and action is in an append-only access record (path only, never a value).
 */

const NOT_FOUND = "Support access request not found.";

export type SupportEventKind = "ENTERED" | "PAGE" | "ACTION" | "REFUSED_WRITE" | "REFUSED_EXPIRED";

type GrantRow = Awaited<ReturnType<typeof db.supportAccessGrant.findFirstOrThrow>>;

/** Everyone who can say yes for this company: its active Company Administrators. */
const companyAdmins = (organizationId: string) => db.user.findMany({ where: { organizationId, role: "COMPANY_ADMIN", active: true }, select: { email: true, name: true } });

/** Tells the company's administrators something about support access. Never blocks the step it describes. */
async function tell(organizationId: string, subject: string, lines: string[]) {
  try {
    for (const a of await companyAdmins(organizationId)) {
      const text = [`Hello ${a.name},`, "", ...lines, "", "You can see every request, and where support looked, under Settings > Support access."].join("\n");
      await sendEmail({ to: a.email, subject, text, html: `<p>${text.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>")}</p>` });
    }
  } catch (e) {
    logger.warn("support_access_email_failed", { error: e });
  }
}

/** The audit entry goes into the COMPANY's own log, with the platform person as the actor. */
const inCompany = (ctx: Ctx, organizationId: string): Ctx => (ctx.orgId === organizationId ? ctx : { ...ctx, orgId: organizationId, homeOrgId: ctx.orgId });

/** A platform administrator asks to look at one company's records. Nothing is opened until that company's Company Administrator agrees. */
export async function requestSupportAccess(ctx: Ctx, v: { organizationId: string; areas: string[]; hours: number; reason: string }) {
  assertCan(ctx, "support.access.request");
  const problems = requestProblems(v);
  if (problems.length) throw new BusinessError(problems.join(" "));
  if (v.organizationId === ctx.orgId) throw new BusinessError("That is your own organization: you do not need a grant to work in it.");
  const company = await db.organization.findUnique({ where: { id: v.organizationId }, select: { id: true, name: true } });
  if (!company) throw new BusinessError("Company not found.");
  if (!(await companyAdmins(company.id)).length) throw new BusinessError(`${company.name} has no active Company Administrator to authorise access, so support cannot be let in.`);
  const reason = v.reason.trim();
  const g = await db.supportAccessGrant.create({
    data: { organizationId: company.id, supportUserId: ctx.userId, supportName: ctx.name, reason, areas: v.areas, requestedHours: v.hours },
    select: { id: true },
  });
  await logAudit(inCompany(ctx, company.id), { action: "SUPPORT_ACCESS_REQUESTED", entity: "SupportAccessGrant", entityId: g.id, newValue: { areas: v.areas, hours: v.hours, requestedBy: ctx.name }, reason });
  await tell(company.id, "Support has asked to look at your company's records", [
    `${ctx.name} from WorkforcePay support has asked for read-only access to ${company.name} for ${v.hours} hour${v.hours === 1 ? "" : "s"}.`,
    `Areas: ${v.areas.map((a) => AREA_LABELS[a as SupportArea] ?? a).join("; ")}.`,
    `Reason given: ${reason}`,
    "Nothing is opened until you agree. You can decline, or revoke it at any time.",
  ]);
  return g;
}

async function grantFor(ctx: Ctx, id: string): Promise<GrantRow> {
  const g = await db.supportAccessGrant.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!g) throw new BusinessError(NOT_FOUND);
  return g;
}

/** The company's Company Administrator says yes. The grant opens now and lasts the hours asked for. */
export async function authoriseSupportAccess(ctx: Ctx, grantId: string) {
  assertCan(ctx, "support.access.manage");
  const g = await grantFor(ctx, grantId);
  if (g.status !== "REQUESTED") throw new BusinessError("That request is not waiting for an answer.");
  const asker = await db.user.findUnique({ where: { id: g.supportUserId }, select: { active: true, role: true } });
  if (!asker?.active || asker.role !== "SUPER_ADMIN") throw new BusinessError("The person who asked is no longer an active platform administrator.");
  const now = new Date();
  const { startsAt, endsAt } = grantWindow(now, g.requestedHours);
  const moved = await db.supportAccessGrant.updateMany({
    where: { id: g.id, organizationId: ctx.orgId, status: "REQUESTED" },
    data: { status: "ACTIVE", authorisedByUserId: ctx.userId, authorisedBy: ctx.name, authorisedAt: now, startsAt, endsAt },
  });
  if (moved.count !== 1) throw new BusinessError("That request is not waiting for an answer.");
  await logAudit(ctx, { action: "SUPPORT_ACCESS_AUTHORISED", entity: "SupportAccessGrant", entityId: g.id, newValue: { areas: g.areas, startsAt, endsAt, supportUser: g.supportName } });
}

async function close(ctx: Ctx, g: GrantRow, status: "DECLINED" | "REVOKED" | "ENDED_EARLY", from: string, reason: string, action: string) {
  const moved = await db.supportAccessGrant.updateMany({
    where: { id: g.id, organizationId: g.organizationId, status: from },
    data: { status, closedAt: new Date(), closedByUserId: ctx.userId, closedBy: ctx.name, closeReason: reason },
  });
  if (moved.count !== 1) throw new BusinessError(from === "REQUESTED" ? "That request is not waiting for an answer." : "That access is not active.");
  await logAudit(inCompany(ctx, g.organizationId), { action, entity: "SupportAccessGrant", entityId: g.id, newValue: { status, supportUser: g.supportName }, reason });
}

const needReason = (r: string) => {
  const t = (r ?? "").trim();
  if (t.length < 3) throw new BusinessError("Give a reason.");
  return t;
};

/** The Company Administrator says no. */
export async function declineSupportAccess(ctx: Ctx, grantId: string, reason: string) {
  assertCan(ctx, "support.access.manage");
  const g = await grantFor(ctx, grantId);
  if (g.status !== "REQUESTED") throw new BusinessError("That request is not waiting for an answer.");
  await close(ctx, g, "DECLINED", "REQUESTED", needReason(reason), "SUPPORT_ACCESS_DECLINED");
}

/** The Company Administrator takes access away while it is on. The very next request from the support person is refused. */
export async function revokeSupportAccess(ctx: Ctx, grantId: string, reason: string) {
  assertCan(ctx, "support.access.manage");
  const g = await grantFor(ctx, grantId);
  if (g.status !== "ACTIVE") throw new BusinessError("That access is not active.");
  await close(ctx, g, "REVOKED", "ACTIVE", needReason(reason), "SUPPORT_ACCESS_REVOKED");
}

/** The support person finishes early. No permission is needed beyond being the person it was granted to, so it works from inside a support session too. */
export async function endSupportAccess(ctx: Ctx, grantId: string) {
  const g = await db.supportAccessGrant.findFirst({ where: { id: grantId, supportUserId: ctx.userId } });
  if (!g) throw new BusinessError(NOT_FOUND);
  if (g.status !== "ACTIVE") throw new BusinessError("That access is not active.");
  await close(ctx, g, "ENDED_EARLY", "ACTIVE", "Ended by the support person.", "SUPPORT_ACCESS_ENDED");
}

/** The grant that is open for this person in this company right now, or nothing. Read from the database on every call: revoking or running out takes effect at once. */
export async function liveGrantFor(userId: string, organizationId: string, now: Date = new Date()) {
  const rows = await db.supportAccessGrant.findMany({ where: { supportUserId: userId, organizationId, status: "ACTIVE" }, orderBy: { endsAt: "desc" } });
  return rows.find((g) => isLive(g, now)) ?? null;
}

/**
 * The support session this person has in this company right now: the grant's id, areas and end time. Only for an active platform administrator (a person whose role has changed since is not
 * let in). `getSession` calls this on every request, and so does nothing else stand between a grant and a session.
 */
export async function supportSessionFor(userId: string, organizationId: string, now: Date = new Date()) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
  if (!u || !u.active || u.role !== "SUPER_ADMIN") return null;
  const g = await liveGrantFor(userId, organizationId, now);
  return g ? { id: g.id, areas: g.areas, endsAt: g.endsAt!.toISOString() } : null;
}

/** Adds one line to the access record. Never throws away an error: a support session whose access cannot be recorded must not carry on. */
export async function recordSupportEvent(grant: { id: string; organizationId: string }, userId: string, kind: SupportEventKind, path?: string | null) {
  await db.supportAccessEvent.create({
    data: { organizationId: grant.organizationId, grantId: grant.id, userId, kind, path: path ? path.split("?")[0].slice(0, 300) : null },
  });
}

/** A request was refused because the grant had ended or been revoked: the access record says so, against the most recent grant this person had in that company. Best effort. */
export async function recordExpiredSupportAttempt(userId: string, organizationId: string, path?: string | null) {
  try {
    const last = await db.supportAccessGrant.findFirst({ where: { supportUserId: userId, organizationId, status: { in: ["ACTIVE", "REVOKED", "ENDED_EARLY"] } }, orderBy: { authorisedAt: "desc" }, select: { id: true, organizationId: true } });
    if (last) await recordSupportEvent(last, userId, "REFUSED_EXPIRED", path);
  } catch (e) {
    logger.warn("support_access_expired_record_failed", { error: e });
  }
}

/** The support person goes into the company: records it, and tells the company's administrators the first time. The caller then opens the session. */
export async function enterSupportCompany(ctx: Ctx, grantId: string) {
  assertCan(ctx, "support.access.request");
  const me = await db.user.findUnique({ where: { id: ctx.userId }, select: { totpEnabled: true } });
  if (!me?.totpEnabled) throw new BusinessError("Turn on two-factor sign-in under My security before you work in a company's records.");
  const g = await db.supportAccessGrant.findFirst({ where: { id: grantId, supportUserId: ctx.userId }, include: { organization: { select: { name: true } } } });
  if (!g) throw new BusinessError(NOT_FOUND);
  if (!(await supportSessionFor(ctx.userId, g.organizationId)) || !(await liveGrantFor(ctx.userId, g.organizationId))) throw new BusinessError("That access is no longer active.");
  const before = await db.supportAccessEvent.count({ where: { grantId: g.id, kind: "ENTERED" } });
  await recordSupportEvent(g, ctx.userId, "ENTERED", null);
  await logAudit(inCompany(ctx, g.organizationId), { action: "SUPPORT_ACCESS_ENTERED", entity: "SupportAccessGrant", entityId: g.id, newValue: { supportUser: g.supportName } });
  if (before === 0) await tell(g.organizationId, "Support has entered your company", [`${g.supportName} has just started using the read-only access you authorised for ${g.organization.name}.`, `It ends at ${g.endsAt!.toUTCString()}, or sooner if you revoke it.`]);
  return { organizationId: g.organizationId, organizationName: g.organization.name };
}

const LIST_SELECT = { id: true, supportName: true, reason: true, areas: true, requestedHours: true, status: true, requestedAt: true, authorisedBy: true, authorisedAt: true, startsAt: true, endsAt: true, closedBy: true, closedAt: true, closeReason: true } as const;

/** The company's own grants, newest first: what Company Administrators see. */
export async function supportGrantsForCompany(ctx: Ctx) {
  assertCan(ctx, "support.access.manage");
  return db.supportAccessGrant.findMany({ where: { organizationId: ctx.orgId }, select: LIST_SELECT, orderBy: { requestedAt: "desc" }, take: 200 });
}

/** The support person's own grants, with the company's name. */
export async function supportGrantsForSupport(ctx: Ctx) {
  assertCan(ctx, "support.access.request");
  return db.supportAccessGrant.findMany({ where: { supportUserId: ctx.userId }, select: { ...LIST_SELECT, organizationId: true, organization: { select: { name: true } } }, orderBy: { requestedAt: "desc" }, take: 200 });
}

/** Where support went under one grant, in time order. For that company's administrators and for the support person it was granted to; nobody else. */
export async function supportEvents(ctx: Ctx, grantId: string) {
  const g = await db.supportAccessGrant.findUnique({ where: { id: grantId }, select: { id: true, organizationId: true, supportUserId: true } });
  const mine = !!g && g.supportUserId === ctx.userId;
  const theirs = !!g && g.organizationId === ctx.orgId && (await import("@/lib/hr-functions")).canCtx(ctx, "support.access.manage");
  if (!g || (!mine && !theirs)) throw new BusinessError(NOT_FOUND);
  return db.supportAccessEvent.findMany({ where: { grantId }, select: { id: true, userId: true, kind: true, path: true, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 2000 });
}
