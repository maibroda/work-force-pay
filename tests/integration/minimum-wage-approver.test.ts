import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { addDays, iso } from "@/lib/dates";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { decideMinimumWageChange, minimumWageSettingOverview, requestMinimumWageOff } from "@/server/services/minimum-wage-setting";
import { grantMinimumWageApprover, listMinimumWageApprovers, minimumWageApproverOverview, revokeMinimumWageApprover } from "@/server/services/minimum-wage-approver";
import { isolatedOrg, uid } from "../helpers";

/**
 * Naming who may approve switching the minimum wage requirement OFF (docs/plans/minimum-wage-named-approver.md, option B; the founder's answers of 2026-12-15): the owner of a company's register names a
 * user OF THAT COMPANY as an approver, with a reason and an end date of at most one year. The owner is the bureau for a bureau client, the platform administrator for a stand-alone company, and never the
 * company itself. A named approver decides under the same rules as a Company Administrator (never their own request, a reason of 20 characters). Slice 1: the service and the table, no screens.
 * Every company and person here is invented.
 */
const WHY = "Named by the bureau after the adviser's written note that this person reviews minimum wage changes."; // invented
const NOTE = "Asked to switch off: the adviser confirmed in writing that the minimum wage does not apply to this company."; // invented
const OK = "Approved: I read the adviser's written note and agree the requirement does not apply to this company."; // invented
const today = () => iso(new Date());
const inDays = (n: number) => iso(addDays(new Date(), n));

/** A real user (grants point at real users), as a request context. */
async function person(orgId: string, role: Ctx["role"], label: string, over: { external?: boolean; active?: boolean } = {}, home?: string): Promise<Ctx> {
  const u = await db.user.create({
    data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@approver.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", external: over.external ?? false, active: over.active ?? true },
  });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null, homeOrgId: home ?? null };
}

async function world() {
  const bureauOrg = await isolatedOrg();
  const bureauAdmin = await person(bureauOrg.org.id, "COMPANY_ADMIN", "bureau-admin");
  await enableBureau(bureauAdmin);
  const bureauOfficer = await person(bureauOrg.org.id, "PAYROLL_ADMIN", "bureau-officer");
  const rivalOrg = await isolatedOrg();
  const rivalAdmin = await person(rivalOrg.org.id, "COMPANY_ADMIN", "rival-admin");
  await enableBureau(rivalAdmin);
  const { client } = await onboardClient(bureauAdmin, {
    name: `Client ${uid()}`, code: `C${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-11-01", termMonths: 12, perEmployeeRate: 1500, monthlyMinimum: 50000, onboardingFee: 10000,
  } as never);
  const clientAdmin1 = await person(client.id, "COMPANY_ADMIN", "client-admin1");
  const clientAdmin2 = await person(client.id, "COMPANY_ADMIN", "client-admin2");
  const clientPayroll = await person(client.id, "PAYROLL_ADMIN", "client-payroll");
  const clientFinance = await person(client.id, "FINANCE", "client-finance");
  const clientEmployee = await person(client.id, "EMPLOYEE", "client-employee");
  const clientExternal = await person(client.id, "FINANCE", "client-adviser", { external: true });
  const clientInactive = await person(client.id, "PAYROLL_ADMIN", "client-left", { active: false });
  // a stand-alone company (no bureau) and the platform administrator
  const solo = await isolatedOrg();
  const soloAdmin = await person(solo.org.id, "COMPANY_ADMIN", "solo-admin");
  const soloPayroll = await person(solo.org.id, "PAYROLL_ADMIN", "solo-payroll");
  const platformOrg = await isolatedOrg();
  const platform = await person(platformOrg.org.id, "SUPER_ADMIN", "platform");
  return { bureauOrg, bureauAdmin, bureauOfficer, rivalAdmin, client, clientAdmin1, clientAdmin2, clientPayroll, clientFinance, clientEmployee, clientExternal, clientInactive, solo: solo.org, soloAdmin, soloPayroll, platform };
}
type World = Awaited<ReturnType<typeof world>>;
const grantFor = (w: World, who: Ctx, user: Ctx, over: Partial<{ reason: string; endsOn: string }> = {}) =>
  grantMinimumWageApprover(who, { clientOrgId: w.client.id, userId: user.userId, reason: over.reason ?? WHY, endsOn: over.endsOn ?? inDays(180) });
/** Bureau staff working inside the client carry the bureau as their home organization. */
/** Makes a grant look as if it was granted ten days ago and ended `days` ago (an end date before the grant itself is refused by the database). */
const endAgo = (id: string, days: number) =>
  db.minimumWageApproverGrant.update({ where: { id }, data: { grantedAt: new Date(`${inDays(-10)}T00:00:00Z`), endsOn: new Date(`${inDays(-days)}T00:00:00Z`) } });
const bureauInClient = (w: World, who: Ctx): Ctx => ({ ...who, orgId: w.client.id, homeOrgId: w.bureauOrg.org.id });

describe("who may name an approver (the owner of the company's register, never the company itself)", () => {
  it("the manager of the bureau that looks after the client may name one of the client's users", async () => {
    const w = await world();
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    expect(g).toMatchObject({ organizationId: w.client.id, userId: w.clientPayroll.userId, reason: WHY, grantedByUserId: w.bureauAdmin.userId, revokedAt: null });
    expect(iso(g.endsOn)).toBe(inDays(180));
  });
  it("works from inside the client too (bureau staff carry the bureau as their home organization)", async () => {
    const w = await world();
    const g = await grantFor(w, bureauInClient(w, w.bureauAdmin), w.clientFinance);
    expect(g.organizationId).toBe(w.client.id);
  });
  it("the client's own Company Administrator can NEVER name one, although that role holds the bureau right in a bureau of its own", async () => {
    const w = await world();
    await expect(grantFor(w, w.clientAdmin1, w.clientPayroll)).rejects.toThrow();
    expect(await db.minimumWageApproverGrant.count({ where: { organizationId: w.client.id } })).toBe(0);
  });
  it("another bureau's manager cannot name one for this bureau's client (tenant isolation)", async () => {
    const w = await world();
    await expect(grantFor(w, w.rivalAdmin, w.clientPayroll)).rejects.toThrow();
  });
  it("a bureau staff member without the bureau management right cannot", async () => {
    const w = await world();
    await expect(grantFor(w, w.bureauOfficer, w.clientPayroll)).rejects.toThrow();
  });
  it("the platform administrator cannot name one for a bureau's client: that company's owner is the bureau", async () => {
    const w = await world();
    await expect(grantFor(w, w.platform, w.clientPayroll)).rejects.toThrow(/bureau/i);
  });
  it("for a stand-alone company only the platform administrator may; its own Company Administrator and any bureau cannot", async () => {
    const w = await world();
    const input = { clientOrgId: w.solo.id, userId: w.soloPayroll.userId, reason: WHY, endsOn: inDays(90) };
    await expect(grantMinimumWageApprover(w.soloAdmin, input)).rejects.toThrow();
    await expect(grantMinimumWageApprover(w.bureauAdmin, input)).rejects.toThrow();
    const g = await grantMinimumWageApprover(w.platform, input);
    expect(g).toMatchObject({ organizationId: w.solo.id, userId: w.soloPayroll.userId });
  });
});

describe("who may be named, for how long, and why", () => {
  it("a reason of at least 20 characters: 19 is refused, 20 is accepted", async () => {
    const w = await world();
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { reason: "x".repeat(19) })).rejects.toThrow(/reason/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { reason: "x".repeat(20) })).resolves.toBeTruthy();
  });
  it("an end date is required, may be today, may be at most one year (365 days) ahead, and may not be in the past", async () => {
    const w = await world();
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { endsOn: "" })).rejects.toThrow(/end/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { endsOn: "not a date" })).rejects.toThrow(/end/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { endsOn: inDays(-1) })).rejects.toThrow(/end/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { endsOn: inDays(366) })).rejects.toThrow(/year/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientFinance, { endsOn: inDays(365) })).resolves.toBeTruthy();
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll, { endsOn: today() })).resolves.toBeTruthy(); // today is the last day it counts
    expect(await db.minimumWageApproverGrant.count({ where: { organizationId: w.client.id } })).toBe(2);
  });
  it("only an active, employee user of THAT company whose role can open the minimum wage page", async () => {
    const w = await world();
    const other = await person((await isolatedOrg()).org.id, "PAYROLL_ADMIN", "elsewhere");
    await expect(grantFor(w, w.bureauAdmin, other)).rejects.toThrow(/company/i); // another company's user
    await expect(grantFor(w, w.bureauAdmin, w.clientExternal)).rejects.toThrow(/external/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientInactive)).rejects.toThrow(/active/i);
    await expect(grantFor(w, w.bureauAdmin, w.clientEmployee)).rejects.toThrow(/page|view|role/i);
    await expect(grantFor(w, w.bureauAdmin, { ...w.clientPayroll, userId: "no-such-user" })).rejects.toThrow();
    expect(await db.minimumWageApproverGrant.count({ where: { organizationId: w.client.id } })).toBe(0);
  });
  it("a Company Administrator already holds the right by role, so naming one is refused", async () => {
    const w = await world();
    await expect(grantFor(w, w.bureauAdmin, w.clientAdmin1)).rejects.toThrow(/already/i);
  });
  it("the same person cannot be named twice while a grant counts; after a revoke or an end they can", async () => {
    const w = await world();
    const first = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll)).rejects.toThrow(/already/i);
    await revokeMinimumWageApprover(w.bureauAdmin, first.id, "Revoked so the end date can be changed, as the bureau agreed.");
    const second = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    expect(second.id).not.toBe(first.id);
    await endAgo(second.id, 3); // ended, never revoked
    await expect(grantFor(w, w.bureauAdmin, w.clientPayroll)).resolves.toBeTruthy();
  });
});

describe("a named approver decides a request", () => {
  async function asked(w: World) {
    return requestMinimumWageOff(w.clientAdmin1, NOTE);
  }
  it("a named Payroll Administrator approves: the requirement is switched off, the record shows who", async () => {
    const w = await world();
    const req = await asked(w);
    await grantFor(w, w.bureauAdmin, w.clientPayroll);
    const done = await decideMinimumWageChange(w.clientPayroll, req.id, "APPROVE", OK);
    expect(done).toMatchObject({ status: "APPLIED", decidedByUserId: w.clientPayroll.userId });
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.client.id } })).minimumWageApplies).toBe(false);
  });
  it("the same role WITHOUT a grant still cannot decide, and nothing changes", async () => {
    const w = await world();
    const req = await asked(w);
    await expect(decideMinimumWageChange(w.clientPayroll, req.id, "APPROVE", OK)).rejects.toThrow(/permission/i);
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.client.id } })).minimumWageApplies).toBe(true);
  });
  it("a named approver may decline too, with the same 20-character reason", async () => {
    const w = await world();
    const req = await asked(w);
    await grantFor(w, w.bureauAdmin, w.clientFinance);
    await expect(decideMinimumWageChange(w.clientFinance, req.id, "DECLINE", "too short")).rejects.toThrow(/reason/i);
    const done = await decideMinimumWageChange(w.clientFinance, req.id, "DECLINE", "The adviser's note does not cover this company, so it stays on.");
    expect(done.status).toBe("DECLINED");
  });
  it("the person who asked still cannot decide their own request (the Company Administrators are unchanged)", async () => {
    const w = await world();
    const req = await asked(w);
    await expect(decideMinimumWageChange(w.clientAdmin1, req.id, "APPROVE", OK)).rejects.toThrow(/someone else/i);
    const done = await decideMinimumWageChange(w.clientAdmin2, req.id, "APPROVE", OK);
    expect(done.status).toBe("APPLIED");
  });
  it("a revoked grant, an ended grant and another company's grant do not let anyone decide", async () => {
    const w = await world();
    const req = await asked(w);
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await revokeMinimumWageApprover(w.bureauAdmin, g.id, "Revoked: the person moved to another team, as the bureau agreed.");
    await expect(decideMinimumWageChange(w.clientPayroll, req.id, "APPROVE", OK)).rejects.toThrow(/permission/i);
    const g2 = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await endAgo(g2.id, 1);
    await expect(decideMinimumWageChange(w.clientPayroll, req.id, "APPROVE", OK)).rejects.toThrow(/permission/i);
    // a grant row for the same person but for ANOTHER company does not count here
    await db.minimumWageApproverGrant.create({
      data: { organizationId: w.solo.id, userId: w.clientPayroll.userId, reason: WHY, grantedByUserId: "x", grantedBy: "x", grantedByOrganizationId: w.bureauOrg.org.id, endsOn: new Date(`${inDays(30)}T00:00:00Z`) },
    });
    await expect(decideMinimumWageChange(w.clientPayroll, req.id, "APPROVE", OK)).rejects.toThrow(/permission/i);
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.client.id } })).minimumWageApplies).toBe(true);
  });
  it("the overview tells a named approver they may approve, and the same role without a grant that they may not", async () => {
    const w = await world();
    expect((await minimumWageSettingOverview(w.clientPayroll)).canApprove).toBe(false);
    await grantFor(w, w.bureauAdmin, w.clientPayroll);
    expect((await minimumWageSettingOverview(w.clientPayroll)).canApprove).toBe(true);
    expect((await minimumWageSettingOverview(w.clientFinance)).canApprove).toBe(false);
  });
});

describe("revoking, the list and the audit log", () => {
  it("the owner revokes with a reason; the row is kept, with who and when; a second revoke is refused", async () => {
    const w = await world();
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await expect(revokeMinimumWageApprover(w.bureauAdmin, g.id, "short")).rejects.toThrow(/reason/i);
    const done = await revokeMinimumWageApprover(w.bureauAdmin, g.id, "Revoked: the person moved to another team, as the bureau agreed.");
    expect(done).toMatchObject({ id: g.id, revokedByUserId: w.bureauAdmin.userId });
    expect(done.revokedAt).toBeInstanceOf(Date);
    expect(await db.minimumWageApproverGrant.count({ where: { id: g.id } })).toBe(1);
    await expect(revokeMinimumWageApprover(w.bureauAdmin, g.id, "Revoked again by mistake, for the test only.")).rejects.toThrow(/already/i);
  });
  it("only the owner may revoke: not the client's Company Administrator, not another bureau", async () => {
    const w = await world();
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    const why = "Revoked: the person moved to another team, as the bureau agreed.";
    await expect(revokeMinimumWageApprover(w.clientAdmin1, g.id, why)).rejects.toThrow();
    await expect(revokeMinimumWageApprover(w.rivalAdmin, g.id, why)).rejects.toThrow();
    expect((await db.minimumWageApproverGrant.findUniqueOrThrow({ where: { id: g.id } })).revokedAt).toBeNull();
  });
  it("the list shows a company its own named approvers only, and its bureau its client's", async () => {
    const w = await world();
    await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await grantMinimumWageApprover(w.platform, { clientOrgId: w.solo.id, userId: w.soloPayroll.userId, reason: WHY, endsOn: inDays(60) });
    const own = await listMinimumWageApprovers(w.clientAdmin1);
    expect(own.map((r) => r.userId)).toEqual([w.clientPayroll.userId]);
    expect(own[0]).toMatchObject({ name: expect.any(String), endsOn: expect.anything() });
    const soloList = await listMinimumWageApprovers(w.soloAdmin);
    expect(soloList.map((r) => r.userId)).toEqual([w.soloPayroll.userId]);
    const viaBureau = await listMinimumWageApprovers(bureauInClient(w, w.bureauAdmin));
    expect(viaBureau.map((r) => r.userId)).toEqual([w.clientPayroll.userId]);
    await expect(listMinimumWageApprovers(w.clientEmployee)).rejects.toThrow();
  });
  it("the audit log gets granted and revoked entries with ids and the end date, never the typed reasons, in the company's log and the bureau's", async () => {
    const w = await world();
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    await revokeMinimumWageApprover(w.bureauAdmin, g.id, "Revoked: the person moved to another team, as the bureau agreed.");
    const inClient = await db.auditLog.findMany({ where: { organizationId: w.client.id, action: { in: ["MINIMUM_WAGE_APPROVER_GRANTED", "MINIMUM_WAGE_APPROVER_REVOKED"] } } });
    expect(inClient.map((a) => a.action).sort()).toEqual(["MINIMUM_WAGE_APPROVER_GRANTED", "MINIMUM_WAGE_APPROVER_REVOKED"]);
    const inBureau = await db.auditLog.count({ where: { organizationId: w.bureauOrg.org.id, action: { in: ["MINIMUM_WAGE_APPROVER_GRANTED", "MINIMUM_WAGE_APPROVER_REVOKED"] } } });
    expect(inBureau).toBe(2);
    const granted = inClient.find((a) => a.action === "MINIMUM_WAGE_APPROVER_GRANTED")!;
    expect(JSON.stringify(granted.newValue)).toContain(w.clientPayroll.userId);
    expect(JSON.stringify(granted.newValue)).toContain(inDays(180));
    for (const a of inClient) expect(JSON.stringify([a.oldValue, a.newValue, a.reason])).not.toMatch(/adviser|moved to another team/i);
  });
});

describe("the database refuses what the service already refuses", () => {
  const base = (w: World) => ({ organizationId: w.client.id, userId: w.clientPayroll.userId, grantedByUserId: "x", grantedBy: "x", grantedByOrganizationId: w.bureauOrg.org.id });
  it("a reason under 20 characters, an end date more than a year after the grant, and a half-filled revoke", async () => {
    const w = await world();
    const day = (n: number) => new Date(`${inDays(n)}T00:00:00Z`);
    await expect(db.minimumWageApproverGrant.create({ data: { ...base(w), reason: "too short", endsOn: day(30) } })).rejects.toThrow();
    await expect(db.minimumWageApproverGrant.create({ data: { ...base(w), reason: WHY, endsOn: day(367) } })).rejects.toThrow();
    await expect(db.minimumWageApproverGrant.create({ data: { ...base(w), reason: WHY, endsOn: day(-2) } })).rejects.toThrow();
    await expect(db.minimumWageApproverGrant.create({ data: { ...base(w), reason: WHY, endsOn: day(30), revokedAt: new Date() } })).rejects.toThrow();
    await expect(db.minimumWageApproverGrant.create({ data: { ...base(w), reason: WHY, endsOn: day(30) } })).resolves.toBeTruthy();
  });
});

describe("what the company page shows (slice 2): the named approvers, and the naming form only to the owner", () => {
  it("the bureau manager working inside the client may name, and is offered exactly the people who qualify", async () => {
    const w = await world();
    const o = await minimumWageApproverOverview(bureauInClient(w, w.bureauAdmin));
    expect(o.canName).toBe(true);
    // qualify: the Payroll Administrator and Finance; not the Company Administrators (they hold the right by role), the Employee (cannot open the page), the external adviser or the person who left
    expect(o.candidates.map((c) => c.id).sort()).toEqual([w.clientPayroll.userId, w.clientFinance.userId].sort());
    expect(o.candidates[0]).toMatchObject({ name: expect.any(String), role: expect.any(String) });
  });
  it("a person already named, or one whose grant ended, is offered again only when no grant counts", async () => {
    const w = await world();
    const g = await grantFor(w, w.bureauAdmin, w.clientPayroll);
    let o = await minimumWageApproverOverview(bureauInClient(w, w.bureauAdmin));
    expect(o.candidates.map((c) => c.id)).toEqual([w.clientFinance.userId]);
    expect(o.approvers.map((a) => [a.userId, a.status])).toEqual([[w.clientPayroll.userId, "ACTIVE"]]);
    await endAgo(g.id, 2);
    o = await minimumWageApproverOverview(bureauInClient(w, w.bureauAdmin));
    expect(o.candidates.map((c) => c.id).sort()).toEqual([w.clientPayroll.userId, w.clientFinance.userId].sort());
    expect(o.approvers[0].status).toBe("ENDED");
  });
  it("the company's own people see the list but never the naming form or any candidates, the Company Administrator included", async () => {
    const w = await world();
    await grantFor(w, w.bureauAdmin, w.clientPayroll);
    for (const who of [w.clientAdmin1, w.clientPayroll, w.clientFinance]) {
      const o = await minimumWageApproverOverview(who);
      expect(o.canName, who.role).toBe(false);
      expect(o.candidates, who.role).toEqual([]);
      expect(o.approvers.length, who.role).toBe(1);
    }
  });
  it("another bureau's manager working in their own company, and another company's people, see none of this client's approvers", async () => {
    const w = await world();
    await grantFor(w, w.bureauAdmin, w.clientPayroll);
    const rival = await minimumWageApproverOverview(w.rivalAdmin);
    expect(rival.approvers).toEqual([]);
    expect(rival.canName).toBe(false);
    expect((await minimumWageApproverOverview(w.soloAdmin)).approvers).toEqual([]);
  });
  it("needs the payroll view right", async () => {
    const w = await world();
    await expect(minimumWageApproverOverview(w.clientEmployee)).rejects.toThrow();
  });
});
