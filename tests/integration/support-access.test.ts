import { describe, expect, it, vi } from "vitest";

const sent: Array<{ to: string; subject: string }> = [];
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (e: { to: string; subject: string }) => void sent.push({ to: e.to, subject: e.subject })) }));

import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { supportCtxRole } from "@/lib/support-access";
import {
  authoriseSupportAccess,
  declineSupportAccess,
  endSupportAccess,
  enterSupportCompany,
  liveGrantFor,
  recordSupportEvent,
  requestSupportAccess,
  revokeSupportAccess,
  supportEvents,
  supportGrantsForCompany,
  supportGrantsForSupport,
  supportSessionFor,
} from "@/server/services/support-access";
import { approveRun, lockRun, reviewRun, runPayroll } from "@/server/services/payroll";
import { markBatchPaid } from "@/server/services/payments";
import { recordTieOut } from "@/server/services/payroll-tie-out";
import { revealEmployeeNin } from "@/server/services/employee-sensitive";
import { getHolidayRecoverySwitch } from "@/server/services/holiday-recovery";
import { auditAlertSettings } from "@/server/services/audit-seal";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll controls P3 (docs/plans/payroll-controls-p3-break-glass-design.md): break-glass support access. A platform person asks, in writing, to look at ONE company's records, read only, in
 * named areas, for 1 to 24 hours; that company's Company Administrator says yes. Every person and company here is invented.
 */
const REASON = "A payroll total does not match what the owner sees; checking the run.";
const NOPE = /permission/i;

async function user(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@support.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** A platform organization with a platform administrator, a company with a Company Administrator (its only payroll person), and a second company with its own administrator. */
async function world() {
  sent.length = 0;
  const platformOrg = await isolatedOrg();
  const companyOrg = await isolatedOrg();
  const otherOrg = await isolatedOrg();
  const support = await user(platformOrg.org.id, "SUPER_ADMIN", "support");
  const support2 = await user(platformOrg.org.id, "SUPER_ADMIN", "support2");
  await db.user.updateMany({ where: { id: { in: [support.userId, support2.userId] } }, data: { totpEnabled: true } }); // two-factor sign-in is on
  const admin = await user(companyOrg.org.id, "COMPANY_ADMIN", "admin");
  const otherAdmin = await user(otherOrg.org.id, "COMPANY_ADMIN", "otheradmin");
  const request = (over: Partial<{ organizationId: string; areas: string[]; hours: number; reason: string }> = {}, who: Ctx = support) =>
    requestSupportAccess(who, { organizationId: companyOrg.org.id, areas: ["PAYROLL"], hours: 4, reason: REASON, ...over });
  const live = async (over: Parameters<typeof request>[0] = {}) => {
    const g = await request(over);
    await authoriseSupportAccess(admin, g.id);
    return g;
  };
  const row = (id: string) => db.supportAccessGrant.findUniqueOrThrow({ where: { id } });
  return { platformOrg, companyOrg, otherOrg, support, support2, admin, otherAdmin, request, live, row };
}

describe("asking for access", () => {
  it("is for the platform administrator only: a Company Administrator, Finance and the Auditor are refused", async () => {
    const w = await world();
    for (const role of ["COMPANY_ADMIN", "FINANCE", "AUDITOR", "PAYROLL_ADMIN", "HR_ADMIN"] as const) await expect(w.request({}, await user(w.platformOrg.org.id, role, role.toLowerCase()))).rejects.toThrow(NOPE);
    const g = await w.request();
    expect(await w.row(g.id)).toMatchObject({ status: "REQUESTED", supportUserId: w.support.userId, organizationId: w.companyOrg.org.id, requestedHours: 4, areas: ["PAYROLL"] });
  }, 120_000);

  it("needs a real area, 1 to 24 whole hours, and a written reason, and the database says the same", async () => {
    const w = await world();
    await expect(w.request({ areas: [] })).rejects.toThrow(/at least one area/i);
    await expect(w.request({ areas: ["NOPE"] })).rejects.toThrow(/not a known area/i);
    await expect(w.request({ hours: 25 })).rejects.toThrow(/between 1 and 24/);
    await expect(w.request({ hours: 0 })).rejects.toThrow(/between 1 and 24/);
    await expect(w.request({ reason: "too short" })).rejects.toThrow(/reason/i);
    const base = { organizationId: w.companyOrg.org.id, supportUserId: w.support.userId, supportName: "x", reason: REASON, areas: ["PAYROLL"], requestedHours: 4 };
    await expect(db.supportAccessGrant.create({ data: { ...base, requestedHours: 25 } })).rejects.toThrow();
    await expect(db.supportAccessGrant.create({ data: { ...base, reason: "short" } })).rejects.toThrow();
    await expect(db.supportAccessGrant.create({ data: { ...base, areas: [] } })).rejects.toThrow();
    await expect(db.supportAccessGrant.create({ data: { ...base, areas: ["PAYROLL", "NOT_AN_AREA"] } })).rejects.toThrow();
    await expect(db.supportAccessGrant.create({ data: { ...base, status: "MAYBE" } })).rejects.toThrow();
  }, 120_000);

  it("cannot be made for your own organization, an unknown company, or a company with no active Company Administrator", async () => {
    const w = await world();
    await expect(w.request({ organizationId: w.platformOrg.org.id })).rejects.toThrow(/own organization/i);
    await expect(w.request({ organizationId: "no-such-company" })).rejects.toThrow(/not found/i);
    const empty = await isolatedOrg();
    await expect(w.request({ organizationId: empty.org.id })).rejects.toThrow(/no active Company Administrator/i);
    await db.user.update({ where: { id: w.admin.userId }, data: { active: false } });
    await expect(w.request()).rejects.toThrow(/no active Company Administrator/i);
  }, 120_000);

  it("does nothing by itself: no access until it is authorised; it is in the company's audit log and the company's administrators are told", async () => {
    const w = await world();
    const g = await w.request();
    expect(await liveGrantFor(w.support.userId, w.companyOrg.org.id)).toBeNull();
    expect(await supportSessionFor(w.support.userId, w.companyOrg.org.id)).toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.companyOrg.org.id, action: "SUPPORT_ACCESS_REQUESTED", entityId: g.id } });
    expect(JSON.stringify(audit.newValue)).toContain("PAYROLL");
    expect(audit.reason).toBe(REASON);
    expect(sent.map((e) => e.to)).toEqual([w.admin.email]);
  }, 120_000);
});

describe("authorising", () => {
  it("is the Company Administrator of THAT company: another company's administrator, the platform administrator and the support person themselves cannot", async () => {
    const w = await world();
    const g = await w.request();
    await expect(authoriseSupportAccess(w.otherAdmin, g.id)).rejects.toThrow(/not found/i);
    await expect(authoriseSupportAccess(w.support, g.id)).rejects.toThrow(NOPE);
    await expect(authoriseSupportAccess({ ...w.support, orgId: w.companyOrg.org.id }, g.id)).rejects.toThrow(NOPE);
    expect((await w.row(g.id)).status).toBe("REQUESTED");
    await authoriseSupportAccess(w.admin, g.id);
    const r = await w.row(g.id);
    expect(r).toMatchObject({ status: "ACTIVE", authorisedByUserId: w.admin.userId });
    expect(r.endsAt!.getTime() - r.startsAt!.getTime()).toBe(4 * 3600_000);
  }, 120_000);

  it("is allowed for a Company Administrator who is the company's only payroll person (decision of 2026-12-12)", async () => {
    const w = await world();
    expect(await db.user.count({ where: { organizationId: w.companyOrg.org.id, active: true } })).toBe(1); // the administrator is the only person in the company
    const g = await w.request({ hours: 24 });
    await authoriseSupportAccess(w.admin, g.id);
    const r = await w.row(g.id);
    expect(r.endsAt!.getTime() - r.startsAt!.getTime()).toBe(24 * 3600_000);
  }, 120_000);

  it("cannot be done twice, or for a request that was declined, and the database refuses an authoriser who is the support person", async () => {
    const w = await world();
    const g = await w.request();
    await authoriseSupportAccess(w.admin, g.id);
    await expect(authoriseSupportAccess(w.admin, g.id)).rejects.toThrow(/waiting/i);
    const d = await w.request();
    await declineSupportAccess(w.admin, d.id, "Not needed today.");
    await expect(authoriseSupportAccess(w.admin, d.id)).rejects.toThrow(/waiting/i);
    expect(await w.row(d.id)).toMatchObject({ status: "DECLINED", closedByUserId: w.admin.userId, closeReason: "Not needed today." });
    await expect(db.supportAccessGrant.update({ where: { id: (await w.request()).id }, data: { status: "ACTIVE", authorisedByUserId: w.support.userId, authorisedAt: new Date(), startsAt: new Date(), endsAt: new Date(Date.now() + 3600_000) } })).rejects.toThrow();
  }, 120_000);

  it("the database refuses a window longer than 24 hours, an end before the start, and an active grant that says nobody allowed it", async () => {
    const w = await world();
    const g = await w.request();
    const at = new Date();
    const ok = { status: "ACTIVE", authorisedByUserId: w.admin.userId, authorisedAt: at, startsAt: at, endsAt: new Date(at.getTime() + 3600_000) };
    await expect(db.supportAccessGrant.update({ where: { id: g.id }, data: { ...ok, endsAt: new Date(at.getTime() + 25 * 3600_000) } })).rejects.toThrow();
    await expect(db.supportAccessGrant.update({ where: { id: g.id }, data: { ...ok, endsAt: new Date(at.getTime() - 1000) } })).rejects.toThrow();
    await expect(db.supportAccessGrant.update({ where: { id: g.id }, data: { status: "ACTIVE" } })).rejects.toThrow();
    await db.supportAccessGrant.update({ where: { id: g.id }, data: ok });
  }, 120_000);
});

describe("when a grant is live", () => {
  it("is live between its start and its end, not before, not after, and not once revoked", async () => {
    const w = await world();
    const g = await w.live();
    const r = await w.row(g.id);
    const at = (ms: number) => new Date(r.startsAt!.getTime() + ms);
    expect((await liveGrantFor(w.support.userId, w.companyOrg.org.id, at(1000)))?.id).toBe(g.id);
    expect(await liveGrantFor(w.support.userId, w.companyOrg.org.id, at(-1000))).toBeNull();
    expect(await liveGrantFor(w.support.userId, w.companyOrg.org.id, at(4 * 3600_000))).toBeNull();
    expect(await liveGrantFor(w.support2.userId, w.companyOrg.org.id, at(1000))).toBeNull(); // somebody else's grant
    expect(await liveGrantFor(w.support.userId, w.otherOrg.org.id, at(1000))).toBeNull(); // another company
  }, 120_000);

  it("is a support session with the granted areas and the end time, only for an active platform administrator", async () => {
    const w = await world();
    const g = await w.live({ areas: ["PAYROLL", "AUDIT"] });
    const s = await supportSessionFor(w.support.userId, w.companyOrg.org.id);
    expect(s).toMatchObject({ id: g.id, areas: ["PAYROLL", "AUDIT"] });
    expect(new Date(s!.endsAt).getTime()).toBeGreaterThan(Date.now());
    await db.user.update({ where: { id: w.support.userId }, data: { role: "FINANCE" } });
    expect(await supportSessionFor(w.support.userId, w.companyOrg.org.id)).toBeNull(); // no longer a platform administrator
    await db.user.update({ where: { id: w.support.userId }, data: { role: "SUPER_ADMIN", active: false } });
    expect(await supportSessionFor(w.support.userId, w.companyOrg.org.id)).toBeNull(); // deactivated
  }, 120_000);

  it("ends at once when the Company Administrator revokes it, or the support person ends it early; neither can be done twice", async () => {
    const w = await world();
    const a = await w.live();
    await expect(revokeSupportAccess(w.otherAdmin, a.id, "Done.")).rejects.toThrow(/not found/i);
    await revokeSupportAccess(w.admin, a.id, "Finished sooner than expected.");
    expect(await w.row(a.id)).toMatchObject({ status: "REVOKED", closedByUserId: w.admin.userId });
    expect(await supportSessionFor(w.support.userId, w.companyOrg.org.id)).toBeNull();
    await expect(revokeSupportAccess(w.admin, a.id, "Again.")).rejects.toThrow(/not active/i);
    const b = await w.live();
    await expect(endSupportAccess(w.support2, b.id)).rejects.toThrow(/not found/i);
    await endSupportAccess(w.support, b.id);
    expect(await w.row(b.id)).toMatchObject({ status: "ENDED_EARLY", closedByUserId: w.support.userId });
    expect(await supportSessionFor(w.support.userId, w.companyOrg.org.id)).toBeNull();
    for (const action of ["SUPPORT_ACCESS_AUTHORISED", "SUPPORT_ACCESS_REVOKED", "SUPPORT_ACCESS_ENDED"]) expect(await db.auditLog.count({ where: { organizationId: w.companyOrg.org.id, action } }), action).toBeGreaterThan(0);
  }, 120_000);

  it("is refused to a support person who has not turned on two-factor sign-in", async () => {
    const w = await world();
    const g = await w.live();
    await db.user.update({ where: { id: w.support.userId }, data: { totpEnabled: false } });
    await expect(enterSupportCompany(w.support, g.id)).rejects.toThrow(/two-factor/i);
    expect(await db.supportAccessEvent.count({ where: { grantId: g.id } })).toBe(0);
  }, 120_000);

  it("is entered through one's own live grant only, and entering is recorded and tells the Company Administrator the first time", async () => {
    const w = await world();
    const g = await w.live();
    sent.length = 0;
    await expect(enterSupportCompany(w.support2, g.id)).rejects.toThrow(/not found|no access/i);
    await expect(enterSupportCompany(w.admin, g.id)).rejects.toThrow(NOPE);
    const e = await enterSupportCompany(w.support, g.id);
    expect(e).toMatchObject({ organizationId: w.companyOrg.org.id });
    expect(sent.map((m) => m.to)).toEqual([w.admin.email]); // first entry: told
    await enterSupportCompany(w.support, g.id);
    expect(sent.length).toBe(1); // not again
    const events = await supportEvents(w.admin, g.id);
    expect(events.filter((x) => x.kind === "ENTERED").length).toBe(2);
    expect(await db.auditLog.count({ where: { organizationId: w.companyOrg.org.id, action: "SUPPORT_ACCESS_ENTERED" } })).toBe(2);
    await revokeSupportAccess(w.admin, g.id, "Enough.");
    await expect(enterSupportCompany(w.support, g.id)).rejects.toThrow(/no longer|not active|no access/i);
  }, 120_000);
});

describe("what a support session can and cannot do", () => {
  const sessionCtx = async (w: Awaited<ReturnType<typeof world>>, areas: string[]): Promise<Ctx> => {
    const g = await w.live({ areas });
    const s = (await supportSessionFor(w.support.userId, w.companyOrg.org.id))!;
    expect(s.id).toBe(g.id);
    return { userId: w.support.userId, orgId: w.companyOrg.org.id, homeOrgId: w.platformOrg.org.id, role: supportCtxRole as unknown as Ctx["role"], name: w.support.name, email: w.support.email, employeeId: null, supportGrant: s };
  };

  it("reads a granted area and is refused an area that was not granted", async () => {
    const w = await world();
    const ctx = await sessionCtx(w, ["PAYROLL"]);
    await expect(getHolidayRecoverySwitch(ctx)).resolves.toBeDefined(); // payroll.view: granted
    await expect(auditAlertSettings(ctx)).rejects.toThrow(NOPE); // audit.view: not granted
  }, 120_000);

  it("is refused every write, review, approval, lock, payment, reconciliation and identifier reveal, even with every area granted", async () => {
    const w = await world();
    const ctx = await sessionCtx(w, ["EMPLOYEES", "PAYROLL", "ATTENDANCE_INPUTS", "LEAVE", "SETTINGS", "AUDIT"]);
    const ID = "does-not-exist";
    await expect(runPayroll(ctx, ID)).rejects.toThrow(NOPE);
    await expect(reviewRun(ctx, ID)).rejects.toThrow(NOPE);
    await expect(approveRun(ctx, ID)).rejects.toThrow(NOPE);
    await expect(lockRun(ctx, ID)).rejects.toThrow(NOPE);
    await expect(markBatchPaid(ctx, ID)).rejects.toThrow(NOPE);
    await expect(recordTieOut(ctx, ID)).rejects.toThrow(NOPE);
    await expect(revealEmployeeNin(ctx, ID, "I would like to see the whole number")).rejects.toThrow(NOPE);
  }, 120_000);

  it("never counts as the company's payroll person, reviewer or approver", async () => {
    const w = await world();
    await w.live();
    const { payrollControlPeople } = await import("@/server/services/payroll-staff");
    const people = await payrollControlPeople(w.companyOrg.org.id, db, new Date());
    expect(people.map((p) => p.id)).not.toContain(w.support.userId);
  }, 120_000);
});

describe("the record of where support went", () => {
  it("holds the kind of access and the path, in time order, and can be read by the company's administrator and the support person only", async () => {
    const w = await world();
    const g = await w.live();
    const grant = await w.row(g.id);
    await recordSupportEvent(grant, w.support.userId, "PAGE", "/payroll/runs");
    await recordSupportEvent(grant, w.support.userId, "REFUSED_WRITE", "/payroll/runs/abc");
    const events = await supportEvents(w.admin, g.id);
    expect(events.map((e) => [e.kind, e.path])).toEqual([["PAGE", "/payroll/runs"], ["REFUSED_WRITE", "/payroll/runs/abc"]]);
    expect(Object.keys(events[0]).sort()).toEqual(["createdAt", "id", "kind", "path", "userId"]); // no values, only where
    expect((await supportEvents(w.support, g.id)).length).toBe(2);
    await expect(supportEvents(w.otherAdmin, g.id)).rejects.toThrow(/not found/i);
    await expect(supportEvents(w.support2, g.id)).rejects.toThrow(/not found/i);
  }, 120_000);

  it("cannot be changed or removed, whoever is connected, and only the known kinds are accepted", async () => {
    const w = await world();
    const g = await w.live();
    const grant = await w.row(g.id);
    await recordSupportEvent(grant, w.support.userId, "PAGE", "/payroll/runs");
    const ev = await db.supportAccessEvent.findFirstOrThrow({ where: { grantId: g.id } });
    await expect(db.supportAccessEvent.update({ where: { id: ev.id }, data: { path: "/elsewhere" } })).rejects.toThrow(/cannot be changed or removed/i);
    await expect(db.supportAccessEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/cannot be changed or removed/i);
    await expect(db.supportAccessEvent.create({ data: { organizationId: grant.organizationId, grantId: g.id, userId: w.support.userId, kind: "SOMETHING_ELSE" } })).rejects.toThrow();
  }, 120_000);
});

describe("isolation between companies", () => {
  it("each company sees only its own grants; the support person sees only their own", async () => {
    const w = await world();
    const g = await w.live();
    expect((await supportGrantsForCompany(w.admin)).map((x) => x.id)).toEqual([g.id]);
    expect(await supportGrantsForCompany(w.otherAdmin)).toEqual([]);
    expect((await supportGrantsForSupport(w.support)).map((x) => x.id)).toEqual([g.id]);
    expect(await supportGrantsForSupport(w.support2)).toEqual([]);
    await expect(declineSupportAccess(w.otherAdmin, g.id, "No.")).rejects.toThrow(/not found/i);
    // a grant for company A opens nothing in company B
    expect(await liveGrantFor(w.support.userId, w.otherOrg.org.id)).toBeNull();
    expect(await supportSessionFor(w.support.userId, w.otherOrg.org.id)).toBeNull();
  }, 120_000);

  it("the company administrator of company A cannot ask for, or see, anything about company B through these calls", async () => {
    const w = await world();
    await expect(requestSupportAccess(w.admin, { organizationId: w.otherOrg.org.id, areas: ["PAYROLL"], hours: 4, reason: REASON })).rejects.toThrow(NOPE);
  }, 120_000);
});
