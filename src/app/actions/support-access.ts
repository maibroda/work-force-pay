"use server";
import { actFor } from "./_run";
import { db } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { BusinessError } from "@/server/services/_base";
import { SUPPORT_AREAS } from "@/lib/support-access";
import * as sa from "@/server/services/support-access";
const act = actFor("support-access.ts");

type V = Record<string, unknown>;
const PATHS = ["/settings/support-access", "/settings/support-requests"];

/** A platform administrator asks to look at one company's records. The company is found by its code; nothing opens until its Company Administrator agrees. */
export async function requestSupportAccessAction(v: V) {
  return act(
    "support.access.request",
    async (ctx) => {
      const code = String(v.companyCode ?? "").trim();
      const company = code ? await db.organization.findFirst({ where: { code: { equals: code, mode: "insensitive" } }, select: { id: true, name: true } }) : null;
      if (!company) throw new BusinessError("Company not found. Give the company's code.");
      const areas = SUPPORT_AREAS.filter((a) => v[`area_${a}`] === true || v[`area_${a}`] === "true");
      await sa.requestSupportAccess(ctx, { organizationId: company.id, areas: [...areas], hours: Number(v.hours ?? 4), reason: String(v.reason ?? "") });
      return { message: `Asked ${company.name}'s Company Administrator. Nothing opens until they agree.` };
    },
    PATHS,
  );
}

/** The company's Company Administrator says yes. */
export async function authoriseSupportAccessAction(id: string) {
  return act("support.access.manage", async (ctx) => {
    await sa.authoriseSupportAccess(ctx, id);
    return { message: "Access authorised. It ends by itself, and you can revoke it at any time." };
  }, PATHS);
}

export async function declineSupportAccessAction(id: string, reason?: string) {
  return act("support.access.manage", async (ctx) => {
    await sa.declineSupportAccess(ctx, id, reason ?? "");
    return { message: "Request declined." };
  }, PATHS);
}

export async function revokeSupportAccessAction(id: string, reason?: string) {
  return act("support.access.manage", async (ctx) => {
    await sa.revokeSupportAccess(ctx, id, reason ?? "");
    return { message: "Access revoked. Support's next request is refused." };
  }, PATHS);
}

/** The support person goes into the company: records it, then opens the read-only session. The session is checked against the grant again on every request. */
export async function enterSupportCompanyAction(grantId: string) {
  return act("support.access.request", async (ctx) => {
    const to = await sa.enterSupportCompany(ctx, grantId);
    const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    await createSession({ userId: user.id, orgId: to.organizationId, role: user.role, name: user.name, email: user.email, employeeId: user.employeeId });
    return { message: `Now looking at ${to.organizationName}, read only.`, redirectTo: "/" };
  }, PATHS);
}

/** The support person finishes early, from inside the session (this is the one action a support session may take without a granted right), and goes back to their own organization. */
export async function endSupportAccessAction(grantId: string) {
  return act(
    undefined,
    async (ctx) => {
      await sa.endSupportAccess(ctx, grantId);
      const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
      await createSession({ userId: user.id, orgId: user.organizationId, role: user.role, name: user.name, email: user.email, employeeId: user.employeeId });
      return { message: "Support access ended.", redirectTo: "/settings/support-requests" };
    },
    PATHS,
    { allowInSupportSession: true },
  );
}
