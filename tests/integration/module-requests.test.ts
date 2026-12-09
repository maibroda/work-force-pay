import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { sendEmail } from "@/lib/email";
import { db } from "@/lib/db";
import { can, ForbiddenError } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { ensureSubscription, modulesOn } from "@/server/services/subscriptions";
import { countPendingModuleRequests, decideModuleRequest, listCompanyModules, listModuleRequests, listMyModuleRequests, requestModule, withdrawModuleRequest } from "@/server/services/module-requests";
import { isolatedOrg } from "../helpers";

/**
 * People Suite, step S2 (docs/plans/core-suite-isolation.md): a company administrator ASKS for a module; only platform staff (or a bureau for its own client) can give it. A request
 * changes nothing by itself. Invented data only.
 */
type World = Awaited<ReturnType<typeof world>>;
async function world() {
  const t = await isolatedOrg();
  const platform: Ctx = { userId: `${t.org.id}-su`, orgId: t.org.id, role: "SUPER_ADMIN", name: "Platform", email: "p@x.test", employeeId: null }; // platform staff work from any company
  await ensureSubscription(db, platform, t.org.id, { planKey: "payroll_essentials", reason: "test" });
  const admin = t.ctx("COMPANY_ADMIN");
  return { t, platform, admin };
}
const live = (w: World) => modulesOn(w.t.org.id);

describe("asking for a module", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  }, 60_000);

  it("is for the company administrator only: payroll, HR, finance, operations and audit staff cannot ask, nor can platform staff", async () => {
    expect(can("COMPANY_ADMIN", "subscription.request")).toBe(true);
    for (const role of ["SUPER_ADMIN", "PAYROLL_ADMIN", "HR_ADMIN", "FINANCE", "OPERATIONS", "AUDITOR", "EMPLOYEE"] as const) expect(can(role, "subscription.request"), role).toBe(false);
    await expect(requestModule(w.t.ctx("PAYROLL_ADMIN"), { moduleKey: "hr", message: "We need leave management." })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requestModule(w.t.ctx("AUDITOR"), { moduleKey: "hr", message: "We need leave management." })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses what cannot be asked for, in plain words, and stores nothing", async () => {
    const before = await db.moduleRequest.count({ where: { organizationId: w.t.org.id } });
    await expect(requestModule(w.admin, { moduleKey: "core", message: "More please." })).rejects.toThrow(/always on|core/i);
    await expect(requestModule(w.admin, { moduleKey: "nonsense", message: "More please." })).rejects.toThrow(/no module called/);
    await expect(requestModule(w.admin, { moduleKey: "payroll", message: "More please." })).rejects.toThrow(/already part of your plan/);
    await expect(requestModule(w.admin, { moduleKey: "production_pay", message: "More please." })).rejects.toThrow(/not available yet/i); // sold but not built
    await expect(requestModule(w.admin, { moduleKey: "hr", message: "  " })).rejects.toThrow(/short message/i);
    await expect(requestModule(w.admin, { moduleKey: "hr", message: "x".repeat(1001) })).rejects.toThrow(/1,000|too long/i);
    expect(await db.moduleRequest.count({ where: { organizationId: w.t.org.id } })).toBe(before);
  });

  it("records a request, changes no module, and refuses the same module while one is waiting", async () => {
    const r = await requestModule(w.admin, { moduleKey: "hr", message: "We want leave, probation and exit in the app." });
    expect(r).toMatchObject({ moduleKey: "hr", status: "PENDING", requestedByUserId: w.admin.userId });
    expect(await live(w)).toEqual(["core", "payroll"]); // nothing changed by asking
    await expect(requestModule(w.admin, { moduleKey: "hr", message: "Asking again." })).rejects.toThrow(/already asked/i);
    // the database refuses a second waiting request too, whatever the application does
    await expect(db.moduleRequest.create({ data: { organizationId: w.t.org.id, moduleKey: "hr", message: "x", requestedBy: "x", requestedByUserId: "x" } })).rejects.toThrow();
    const audit = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "MODULE_REQUESTED" } });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit!.newValue)).not.toContain("leave, probation"); // the free text stays out of the audit log
  });

  it("is seen by the company that made it and by platform staff, and by no other company", async () => {
    expect((await listMyModuleRequests(w.admin)).map((r) => r.moduleKey)).toEqual(["hr"]);
    expect((await listModuleRequests(w.platform, { status: "PENDING" })).some((r) => r.organizationId === w.t.org.id && r.moduleKey === "hr")).toBe(true);
    const other = await world();
    expect(await listMyModuleRequests(other.admin)).toEqual([]);
    expect(await listModuleRequests(w.admin)).toEqual([]); // a company administrator holds the bureau right too, but lists only the companies it is the bureau OF: none, so not even its own, let alone anyone else's
    await expect(listModuleRequests(w.t.ctx("PAYROLL_ADMIN"))).rejects.toBeInstanceOf(ForbiddenError); // and a role without either right is refused outright
    const mine = (await listMyModuleRequests(w.admin))[0];
    await expect(withdrawModuleRequest(other.admin, mine.id)).rejects.toThrow(/not found/i); // another company cannot even tell it exists
  }, 60_000);

  it("can be withdrawn by the person who made it, and then asked for again", async () => {
    const mine = (await listMyModuleRequests(w.admin)).find((r) => r.status === "PENDING")!;
    await expect(withdrawModuleRequest(w.t.ctx("COMPANY_ADMIN", null, 2), mine.id)).rejects.toThrow(/only the person who asked/i);
    const done = await withdrawModuleRequest(w.admin, mine.id);
    expect(done.status).toBe("WITHDRAWN");
    await expect(withdrawModuleRequest(w.admin, mine.id)).rejects.toThrow(/already/i);
    const again = await requestModule(w.admin, { moduleKey: "hr", message: "We do want it after all." });
    expect(again.status).toBe("PENDING");
  });
});

describe("deciding a request", () => {
  it("is for platform staff: the company administrator cannot approve their own request", async () => {
    const w = await world();
    const r = await requestModule(w.admin, { moduleKey: "hr", message: "We want HR." });
    await expect(decideModuleRequest(w.admin, r.id, "APPROVE", "ok")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideModuleRequest(w.t.ctx("PAYROLL_ADMIN"), r.id, "APPROVE", "ok")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await live(w)).toEqual(["core", "payroll"]);
    expect((await db.moduleRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("PENDING");
  }, 60_000);

  it("approving gives the module through the subscription (history and audit), marks who decided and when, and cannot be done twice", async () => {
    const w = await world();
    const r = await requestModule(w.admin, { moduleKey: "hr", message: "We want HR." });
    const done = await decideModuleRequest(w.platform, r.id, "APPROVE", "Agreed on the call.");
    expect(done).toMatchObject({ status: "APPROVED", decidedByUserId: w.platform.userId, decisionNote: "Agreed on the call." });
    expect(done.decidedAt).not.toBeNull();
    expect(await live(w)).toEqual(["core", "hr", "payroll"]);
    const events = await db.subscriptionEvent.findMany({ where: { organizationId: w.t.org.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.kind)).toContain("MODULE_ADDED");
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "MODULE_REQUEST_APPROVED" } })).toBe(1);
    await expect(decideModuleRequest(w.platform, r.id, "APPROVE", "again")).rejects.toThrow(/already/i);
    await expect(decideModuleRequest(w.platform, r.id, "DECLINE", "changed my mind")).rejects.toThrow(/already/i);
  }, 60_000);

  it("refuses to approve a module whose needs are missing, says what is missing, and leaves the request waiting", async () => {
    const w = await world();
    const r = await requestModule(w.admin, { moduleKey: "payables_procurement", message: "Purchase orders please." }); // needs Accounting
    await expect(decideModuleRequest(w.platform, r.id, "APPROVE", "ok")).rejects.toThrow(/Accounting/);
    expect((await db.moduleRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("PENDING");
    expect(await live(w)).toEqual(["core", "payroll"]);
  }, 60_000);

  it("declining needs a reason, adds nothing, and the company can see the reason", async () => {
    const w = await world();
    const r = await requestModule(w.admin, { moduleKey: "crm", message: "Sales pipeline." });
    await expect(decideModuleRequest(w.platform, r.id, "DECLINE", "  ")).rejects.toThrow(/reason/i);
    const done = await decideModuleRequest(w.platform, r.id, "DECLINE", "Not on your plan yet; we will call you.");
    expect(done.status).toBe("DECLINED");
    expect(await live(w)).toEqual(["core", "payroll"]);
    const seen = (await listMyModuleRequests(w.admin)).find((x) => x.id === r.id)!;
    expect(seen).toMatchObject({ status: "DECLINED", decisionNote: "Not on your plan yet; we will call you." });
  }, 60_000);

  it("never decides another company's request by guessing its number from your own company (platform staff may decide any; nobody else)", async () => {
    const a = await world();
    const b = await world();
    const r = await requestModule(a.admin, { moduleKey: "hr", message: "We want HR." });
    await expect(decideModuleRequest(b.admin, r.id, "APPROVE", "ok")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await live(b)).toEqual(["core", "payroll"]);
  }, 60_000);
});

describe("the platform's list of companies and their modules", () => {
  it("shows each company's plan and today's modules to platform staff, and is refused to everyone else", async () => {
    const w = await world();
    const rows = await listCompanyModules(w.platform);
    expect(rows.find((r) => r.id === w.t.org.id)).toMatchObject({ planKey: "payroll_essentials", modules: ["core", "payroll"] });
    await expect(listCompanyModules(w.admin)).rejects.toBeInstanceOf(ForbiddenError);
  }, 60_000);

  it("never leaves a company out: with more than 500 companies in front of it by name, a company is still listed", async () => {
    const w = await world();
    const tag = Date.now().toString(36);
    await db.organization.createMany({ data: Array.from({ length: 501 }, (_, i) => ({ name: `000 list check ${i}`, code: `LC-${tag}-${i}` })) }); // digits sort before the letters a test company's name starts with
    const rows = await listCompanyModules(w.platform);
    expect(rows.length).toBeGreaterThan(501);
    expect(rows.find((r) => r.id === w.t.org.id)).toMatchObject({ planKey: "payroll_essentials" });
  }, 60_000);
});

describe("telling the platform administrator", () => {
  const mail = vi.mocked(sendEmail);
  beforeEach(() => mail.mockClear());

  it("the badge can never take a page down: if the count cannot be read (for example the table is not there yet), it is zero", async () => {
    const w = await world();
    const spy = vi.spyOn(db.moduleRequest, "count").mockRejectedValueOnce(new Error("relation \"ModuleRequest\" does not exist"));
    try {
      expect(await countPendingModuleRequests(w.platform)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  async function platformUsers(orgId: string) {
    const tag = Math.random().toString(36).slice(2, 8);
    const on = await db.user.create({ data: { organizationId: orgId, email: `platform-on-${tag}@mr.test`, name: "Platform On", role: "SUPER_ADMIN", passwordHash: "x", active: true } });
    const off = await db.user.create({ data: { organizationId: orgId, email: `platform-off-${tag}@mr.test`, name: "Platform Off", role: "SUPER_ADMIN", passwordHash: "x", active: false } });
    const payroll = await db.user.create({ data: { organizationId: orgId, email: `payroll-${tag}@mr.test`, name: "Payroll", role: "PAYROLL_ADMIN", passwordHash: "x", active: true } });
    return { on, off, payroll };
  }

  it("emails each active platform administrator when a request is made, naming the company, the module and who asked, and nobody else", async () => {
    const w = await world();
    const u = await platformUsers(w.t.org.id);
    await requestModule(w.admin, { moduleKey: "hr", message: "We need leave management for our guards." });
    const sentTo = mail.mock.calls.map((c) => c[0].to);
    expect(sentTo).toContain(u.on.email);
    expect(sentTo).not.toContain(u.off.email); // an inactive account is not written to
    expect(sentTo).not.toContain(u.payroll.email); // only platform administrators
    const mine = mail.mock.calls.map((c) => c[0]).find((m) => m.to === u.on.email)!;
    expect(mine.subject).toMatch(/HR/);
    expect(mine.text).toContain(w.t.org.name);
    expect(mine.text).toContain("/settings/module-requests");
  }, 60_000);

  it("never blocks or fails the request: if the email cannot be sent, the request is still stored and still waiting", async () => {
    const w = await world();
    await platformUsers(w.t.org.id);
    mail.mockRejectedValue(new Error("mail server down"));
    try {
      const row = await requestModule(w.admin, { moduleKey: "hr", message: "We need leave management." });
      expect(row.status).toBe("PENDING");
      expect(await db.moduleRequest.count({ where: { id: row.id, status: "PENDING" } })).toBe(1);
    } finally {
      mail.mockReset();
      mail.mockResolvedValue(undefined);
    }
  }, 60_000);

  it("sends nothing when the request is refused (a module already in the plan, or a second request for the same module)", async () => {
    const w = await world();
    await platformUsers(w.t.org.id);
    await expect(requestModule(w.admin, { moduleKey: "payroll", message: "More please." })).rejects.toThrow(/already part of your plan/);
    expect(mail).not.toHaveBeenCalled();
    await requestModule(w.admin, { moduleKey: "hr", message: "First ask." });
    mail.mockClear();
    await expect(requestModule(w.admin, { moduleKey: "hr", message: "Second ask." })).rejects.toThrow(/already asked/);
    expect(mail).not.toHaveBeenCalled();
  }, 60_000);

  it("counts the waiting requests for platform staff (the badge): a new one adds one, a decision or a withdrawal takes it off, and everyone else sees zero", async () => {
    const w = await world();
    const before = await countPendingModuleRequests(w.platform);
    const a = await requestModule(w.admin, { moduleKey: "hr", message: "We need leave management." });
    expect(await countPendingModuleRequests(w.platform)).toBe(before + 1);
    const b = await requestModule(w.admin, { moduleKey: "crm", message: "We need a pipeline." });
    expect(await countPendingModuleRequests(w.platform)).toBe(before + 2);
    await withdrawModuleRequest(w.admin, a.id);
    expect(await countPendingModuleRequests(w.platform)).toBe(before + 1);
    await decideModuleRequest(w.platform, b.id, "DECLINE", "Not on your plan yet.");
    expect(await countPendingModuleRequests(w.platform)).toBe(before);
    expect(await countPendingModuleRequests(w.admin)).toBe(0); // a company administrator is not refused, but is told nothing
    expect(await countPendingModuleRequests(w.t.ctx("PAYROLL_ADMIN"))).toBe(0);
  }, 60_000);
});
