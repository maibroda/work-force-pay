/**
 * Module requests (People Suite step S2 of docs/plans/core-suite-isolation.md): a company administrator ASKS for a module their company does not have. Asking changes nothing.
 * Platform staff (or a bureau's administrator, for the bureau's own clients) approve or decline; approving adds the module through the subscription service, in the same
 * transaction, so the subscription history and the audit log record it exactly as for any other change, and the request is marked approved only if the module was really added.
 *
 * Telling the platform: the stored request is the source of truth and the badge (countPendingModuleRequests) is computed from it. An email to each active platform administrator is a side
 * effect after the request is stored; it can never block or fail the request.
 *
 * What the audit log holds: the request's id and the module's key, never the free text the company wrote (that stays in the request itself).
 */
import type { ModuleRequest, Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { can, ForbiddenError } from "@/lib/auth/permissions";
import { sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { MODULES, type ModuleKey } from "@/lib/entitlements/catalogue";
import { BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { addModule, mayManage, modulesOn } from "./subscriptions";

export const MAX_MESSAGE = 1000;
const isModule = (k: string): k is ModuleKey => Object.prototype.hasOwnProperty.call(MODULES, k);
const word = (s: string) => s.toLowerCase();

/** Asks for a module. Refused, in plain words and storing nothing, if it cannot be asked for. */
export async function requestModule(ctx: Ctx, input: { moduleKey: string; message: string }): Promise<ModuleRequest> {
  if (!can(ctx.role, "subscription.request")) throw new ForbiddenError("subscription.request");
  const key = String(input.moduleKey ?? "").trim();
  if (!isModule(key)) throw new BusinessError(`There is no module called "${key}".`);
  const def = MODULES[key];
  if (key === "core") throw new BusinessError("The core platform is always on; there is nothing to ask for.");
  if (def.status === "planned") throw new BusinessError(`${def.name} is not available yet, so it cannot be requested.`);
  const message = String(input.message ?? "").trim();
  if (!message) throw new BusinessError("Add a short message saying why you need it.");
  if (message.length > MAX_MESSAGE) throw new BusinessError(`That message is too long: keep it to ${MAX_MESSAGE.toLocaleString("en-US")} characters or fewer.`);
  const have = await modulesOn(ctx.orgId);
  if (have === null) throw new BusinessError("Your company has no subscription yet. Ask whoever looks after your account.");
  if (have.includes(key)) throw new BusinessError(`${def.name} is already part of your plan.`);
  const waiting = await db.moduleRequest.findFirst({ where: { organizationId: ctx.orgId, moduleKey: key, status: "PENDING" }, select: { id: true } });
  if (waiting) throw new BusinessError(`You have already asked for ${def.name}; it is waiting for a decision.`);
  let row: ModuleRequest;
  try {
    row = await db.$transaction(async (tx) => {
      const created = await tx.moduleRequest.create({ data: { organizationId: ctx.orgId, moduleKey: key, message, requestedBy: ctx.name, requestedByUserId: ctx.userId } });
      await logAudit(ctx, { action: "MODULE_REQUESTED", entity: "ModuleRequest", entityId: created.id, newValue: { moduleKey: key } }, tx);
      return created;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new BusinessError(`You have already asked for ${def.name}; it is waiting for a decision.`); // the database's own guard, if two clicks raced
    throw e;
  }
  await tellPlatform(ctx, row, def.name);
  return row;
}

/** Emails each active platform administrator that a request is waiting. Best effort: a failure is logged and never reaches the person who asked. */
async function tellPlatform(ctx: Ctx, row: ModuleRequest, moduleName: string): Promise<void> {
  try {
    const [org, admins] = await Promise.all([
      db.organization.findUnique({ where: { id: row.organizationId }, select: { name: true } }),
      db.user.findMany({ where: { role: "SUPER_ADMIN", active: true }, select: { email: true } }),
    ]);
    const company = org?.name ?? "A company";
    const link = `${process.env.APP_URL ?? "http://localhost:3000"}/settings/module-requests`;
    const text = [`${company} has asked for ${moduleName}.`, `Asked by: ${ctx.name}`, `Their message: ${row.message}`, "", `Decide here: ${link}`, "Nothing changes until you approve or decline it."].join("\n");
    const html = `<div style="font-family:system-ui,sans-serif;max-width:600px">${text.split("\n").map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("")}</div>`;
    for (const to of new Set(admins.map((a) => a.email.trim().toLowerCase()).filter(Boolean))) {
      try {
        await sendEmail({ to, subject: `Module request: ${company} asks for ${moduleName}`, text, html });
      } catch (e) {
        logger.error("module_request_email_failed", { requestId: row.id, error: e });
      }
    }
  } catch (e) {
    logger.error("module_request_notify_failed", { requestId: row.id, error: e });
  }
}

/** The badge for platform staff: how many requests are waiting. Everyone else gets zero (not an error: the layout asks on every page). Computed from the requests themselves. A badge must never take a page down, so if the count cannot be read (for example the table is not there yet) it is zero and the failure is logged. */
export async function countPendingModuleRequests(ctx: Ctx): Promise<number> {
  if (!can(ctx.role, "subscription.manage")) return 0;
  try {
    return await db.moduleRequest.count({ where: { status: "PENDING" } });
  } catch (e) {
    logger.error("module_request_count_failed", { error: e });
    return 0;
  }
}

/** The caller's own company's requests, newest first. */
export async function listMyModuleRequests(ctx: Ctx): Promise<ModuleRequest[]> {
  if (!can(ctx.role, "subscription.view")) throw new ForbiddenError("subscription.view");
  return db.moduleRequest.findMany({ where: { organizationId: ctx.orgId }, orderBy: { createdAt: "desc" }, take: 100 });
}

/** Everyone's requests for platform staff; a bureau's administrator sees only the bureau's own clients'. Anyone else is refused. */
export async function listModuleRequests(ctx: Ctx, opts: { status?: "PENDING" | "APPROVED" | "DECLINED" | "WITHDRAWN" } = {}) {
  const platform = can(ctx.role, "subscription.manage");
  if (!platform && !can(ctx.role, "bureau.manage")) throw new ForbiddenError("subscription.manage");
  const where: Prisma.ModuleRequestWhereInput = {
    ...(opts.status ? { status: opts.status } : {}),
    ...(platform ? {} : { organization: { bureauOrganizationId: ctx.homeOrgId ?? ctx.orgId } }),
  };
  return db.moduleRequest.findMany({ where, include: { organization: { select: { name: true, code: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
}

/** Platform staff only: every company with its plan and the modules it has today (read-only; changing them is the subscription service's job). */
export async function listCompanyModules(ctx: Ctx) {
  if (!can(ctx.role, "subscription.manage")) throw new ForbiddenError("subscription.manage");
  const now = new Date();
  const orgs = await db.organization.findMany({
    select: { id: true, name: true, code: true, subscription: { select: { planKey: true, status: true, modules: { select: { moduleKey: true, startsOn: true, endsOn: true } } } } },
    orderBy: { name: "asc" },
  });
  return orgs.map((o) => ({
    id: o.id,
    name: o.name,
    code: o.code,
    planKey: o.subscription?.planKey ?? null,
    modules: (o.subscription?.modules ?? []).filter((m) => m.startsOn <= now && (!m.endsOn || m.endsOn > now)).map((m) => m.moduleKey as ModuleKey).sort((a, b) => Object.keys(MODULES).indexOf(a) - Object.keys(MODULES).indexOf(b)),
  }));
}

/** The person who asked can take the request back while it is waiting. Another company cannot even tell that it exists. */
export async function withdrawModuleRequest(ctx: Ctx, id: string): Promise<ModuleRequest> {
  if (!can(ctx.role, "subscription.request")) throw new ForbiddenError("subscription.request");
  const row = await db.moduleRequest.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!row) throw new BusinessError("That request was not found.");
  if (row.status !== "PENDING") throw new BusinessError(`That request has already been ${word(row.status)}.`);
  if (row.requestedByUserId !== ctx.userId) throw new BusinessError("Only the person who asked can withdraw a request.");
  return db.$transaction(async (tx) => {
    const done = await tx.moduleRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date(), decidedBy: ctx.name, decidedByUserId: ctx.userId } });
    if (done.count !== 1) throw new BusinessError("That request has already been decided.");
    await logAudit(ctx, { action: "MODULE_REQUEST_WITHDRAWN", entity: "ModuleRequest", entityId: id, newValue: { moduleKey: row.moduleKey } }, tx);
    return tx.moduleRequest.findUniqueOrThrow({ where: { id } });
  });
}

/**
 * Approve or decline. Platform staff, or the bureau administrator of the requesting company's bureau; never the company itself, and never the person who asked.
 * Approving goes through `addModule`: a module whose needs are missing is refused, with what is missing, and the request stays waiting.
 */
export async function decideModuleRequest(ctx: Ctx, id: string, decision: "APPROVE" | "DECLINE", note: string): Promise<ModuleRequest> {
  if (!can(ctx.role, "subscription.manage") && !can(ctx.role, "bureau.manage")) throw new ForbiddenError("subscription.manage");
  const row = await db.moduleRequest.findUnique({ where: { id } });
  if (!row) throw new BusinessError("That request was not found.");
  if (!(await mayManage(ctx, row.organizationId))) throw new ForbiddenError("subscription.manage");
  if (row.requestedByUserId === ctx.userId) throw new BusinessError("You cannot decide a request you made yourself.");
  if (row.status !== "PENDING") throw new BusinessError(`That request has already been ${word(row.status)}.`);
  const text = String(note ?? "").trim();
  const mark = (tx: Prisma.TransactionClient, status: "APPROVED" | "DECLINED") =>
    tx.moduleRequest.updateMany({ where: { id, status: "PENDING" }, data: { status, decidedAt: new Date(), decidedBy: ctx.name, decidedByUserId: ctx.userId, decisionNote: text || null } });
  if (decision === "DECLINE") {
    if (!text) throw new BusinessError("Say why you are declining: the company will read the reason.");
    await db.$transaction(async (tx) => {
      if ((await mark(tx, "DECLINED")).count !== 1) throw new BusinessError("That request has already been decided.");
      await logAudit({ ...ctx, orgId: row.organizationId }, { action: "MODULE_REQUEST_DECLINED", entity: "ModuleRequest", entityId: id, newValue: { moduleKey: row.moduleKey } }, tx);
    });
  } else {
    await addModule(ctx, row.organizationId, row.moduleKey, text || `Requested by ${row.requestedBy}`, {
      inTx: async (tx) => {
        if ((await mark(tx, "APPROVED")).count !== 1) throw new BusinessError("That request has already been decided.");
        await logAudit({ ...ctx, orgId: row.organizationId }, { action: "MODULE_REQUEST_APPROVED", entity: "ModuleRequest", entityId: id, newValue: { moduleKey: row.moduleKey } }, tx);
      },
    });
  }
  return db.moduleRequest.findUniqueOrThrow({ where: { id } });
}
