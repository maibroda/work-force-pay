import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { decideMinimumWageChange, minimumWageSettingOverview, requestMinimumWageOff, switchMinimumWageOn } from "@/server/services/minimum-wage-setting";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding 3b, slice 1b-D1 (docs/plans/minimum-wage-1b-d-screens.md; the founder's answers of 2026-12-13 and 2026-12-14): switching "the statutory minimum wage applies" OFF for a company needs a
 * reason, an audit entry and a SECOND authorised person, who holds a new right that only the Company Administrator has by default. Switching it back ON needs a reason and an audit entry but no second
 * person. Every attempt is kept. Nothing reads the setting yet (the payroll gate, slice 1b-C), so none of this changes any payroll result. Every company and person here is invented.
 */
const WHY = "Company has fewer than 25 workers; the adviser confirmed in writing that the minimum wage does not apply to it."; // invented
const NO = "The adviser's note does not cover this company, so the requirement should stay in place.";

async function world() {
  const t = await isolatedOrg();
  /** Holds the settings right (so may ask) and, being a Company Administrator, the approve right too: it still cannot decide its own request. */
  const asker = t.ctx("COMPANY_ADMIN", null, 1);
  /** Has neither right: the Payroll Administrator does not hold the settings right. */
  const payroll = t.ctx("PAYROLL_ADMIN", null, 9);
  const admin1 = t.ctx("COMPANY_ADMIN", null, 2);
  const admin2 = t.ctx("COMPANY_ADMIN", null, 3);
  const admin3 = t.ctx("COMPANY_ADMIN", null, 4);
  const finance = t.ctx("FINANCE", null, 5);
  const hr = t.ctx("HR_ADMIN", null, 6);
  const auditor = t.ctx("AUDITOR", null, 7);
  const platform = t.ctx("SUPER_ADMIN", null, 8);
  return { t, asker, payroll, admin1, admin2, admin3, finance, hr, auditor, platform };
}
type World = Awaited<ReturnType<typeof world>>;
const applies = async (w: World) => (await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).minimumWageApplies;
const audits = (w: World, action: string) => db.auditLog.findMany({ where: { organizationId: w.t.org.id, action } });

describe("who holds the right to approve a change (the founder's answer: the Company Administrator only, by default)", () => {
  it("the Company Administrator has it; no other role does, the platform administrator included", () => {
    expect(can("COMPANY_ADMIN", "minimumwage.setting.approve" as never)).toBe(true);
    for (const role of ["SUPER_ADMIN", "PAYROLL_ADMIN", "FINANCE", "HR_ADMIN", "AUDITOR"] as const) expect(ROLE_PERMISSIONS[role].includes("minimumwage.setting.approve" as never), role).toBe(false);
  });
});

describe("asking for the requirement to be switched OFF", () => {
  it("someone with the settings right may ask, with a reason; nothing changes until a second person approves", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    expect(r).toMatchObject({ organizationId: w.t.org.id, requestedApplies: false, status: "REQUESTED", requestedByUserId: w.asker.userId, reason: WHY });
    expect(await applies(w)).toBe(true);
    expect((await audits(w, "MINIMUM_WAGE_SETTING_REQUESTED")).length).toBe(1);
  });
  it("is refused without the settings right, without a real reason, and when it is already off", async () => {
    const w = await world();
    await expect(requestMinimumWageOff(w.auditor, WHY)).rejects.toThrow(/permission/);
    await expect(requestMinimumWageOff(w.payroll, WHY)).rejects.toThrow(/permission/);
    await expect(requestMinimumWageOff(w.asker, "no")).rejects.toThrow(/reason/i);
    await expect(requestMinimumWageOff(w.asker, "x".repeat(19))).rejects.toThrow(/reason/i);
    await expect(requestMinimumWageOff(w.asker, `${" ".repeat(10)}${"x".repeat(19)}${" ".repeat(10)}`)).rejects.toThrow(/reason/i);
    expect(await db.minimumWageSettingChange.count({ where: { organizationId: w.t.org.id } })).toBe(0);
    await db.organization.update({ where: { id: w.t.org.id }, data: { minimumWageApplies: false } });
    await expect(requestMinimumWageOff(w.asker, WHY)).rejects.toThrow(/already switched off/i);
    await db.organization.update({ where: { id: w.t.org.id }, data: { minimumWageApplies: true } });
    expect((await requestMinimumWageOff(w.asker, "x".repeat(20))).status).toBe("REQUESTED");
  });
  it("one request waits at a time", async () => {
    const w = await world();
    await requestMinimumWageOff(w.asker, WHY);
    await expect(requestMinimumWageOff(w.admin1, WHY)).rejects.toThrow(/already waiting/i);
    expect(await db.minimumWageSettingChange.count({ where: { organizationId: w.t.org.id } })).toBe(1);
  });
});

describe("a second authorised person decides", () => {
  it("approving switches the requirement off, keeps the record and audits it; the audit holds ids, never the typed reasons", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    const done = await decideMinimumWageChange(w.admin1, r.id, "APPROVE", "Seen the adviser's letter; approved for this company only.");
    expect(done).toMatchObject({ status: "APPLIED", decidedByUserId: w.admin1.userId, decisionReason: "Seen the adviser's letter; approved for this company only." });
    expect(done.decidedAt).not.toBeNull();
    expect(await applies(w)).toBe(false);
    const [a] = await audits(w, "MINIMUM_WAGE_SETTING_APPROVED");
    expect(a).toMatchObject({ entity: "MinimumWageSettingChange", entityId: r.id });
    const text = JSON.stringify([a.oldValue, a.newValue, a.reason]);
    expect(text).not.toContain("adviser");
    expect(text).not.toContain("fewer than 25");
    expect(JSON.stringify((await audits(w, "MINIMUM_WAGE_SETTING_REQUESTED"))[0].newValue)).not.toContain("fewer than 25");
  });
  it("declining keeps the requirement ON, keeps the record, and a new request may follow", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    expect((await decideMinimumWageChange(w.admin1, r.id, "DECLINE", NO)).status).toBe("DECLINED");
    expect(await applies(w)).toBe(true);
    expect((await audits(w, "MINIMUM_WAGE_SETTING_DECLINED")).length).toBe(1);
    expect((await requestMinimumWageOff(w.asker, WHY)).status).toBe("REQUESTED");
  });
  it("the person who asked cannot decide, even holding the right", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.admin1, WHY);
    await expect(decideMinimumWageChange(w.admin1, r.id, "APPROVE", "I would like to approve my own request.")).rejects.toThrow(/asked for this/i);
    expect(await applies(w)).toBe(true);
    expect((await db.minimumWageSettingChange.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("REQUESTED");
  });
  it("nobody without the right can decide: payroll, finance, HR, auditor, the platform administrator (which may ask but never decide)", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    for (const who of [w.payroll, w.finance, w.hr, w.auditor, w.platform]) await expect(decideMinimumWageChange(who, r.id, "APPROVE", "Approving it although I have no right to."), who.role).rejects.toThrow(/permission/);
    expect(await applies(w)).toBe(true);
  });
  it("needs a reason, and cannot decide twice", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    await expect(decideMinimumWageChange(w.admin1, r.id, "APPROVE", "ok")).rejects.toThrow(/reason/i);
    await decideMinimumWageChange(w.admin1, r.id, "DECLINE", NO);
    await expect(decideMinimumWageChange(w.admin2, r.id, "APPROVE", "Changed my mind after it was declined.")).rejects.toThrow(/already declined/i);
    expect(await applies(w)).toBe(true);
  });
  it("two approvers at the same moment: exactly one decision is recorded", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    const out = await Promise.allSettled([
      decideMinimumWageChange(w.admin1, r.id, "APPROVE", "Approving this at the same moment as the other."),
      decideMinimumWageChange(w.admin2, r.id, "APPROVE", "Approving this at the same moment as the first."),
      decideMinimumWageChange(w.admin3, r.id, "DECLINE", "Declining this at the same moment as the others."),
    ]);
    expect(out.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const row = await db.minimumWageSettingChange.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).not.toBe("REQUESTED");
    expect(await applies(w)).toBe(row.status === "DECLINED");
    expect((await audits(w, "MINIMUM_WAGE_SETTING_APPROVED")).length + (await audits(w, "MINIMUM_WAGE_SETTING_DECLINED")).length).toBe(1);
  });
});

describe("switching the requirement back ON", () => {
  it("is direct: a reason and an audit entry, no second person, and the change is kept as a record", async () => {
    const w = await world();
    const r = await requestMinimumWageOff(w.asker, WHY);
    await decideMinimumWageChange(w.admin1, r.id, "APPROVE", "Seen the adviser's letter; approved for this company only.");
    const on = await switchMinimumWageOn(w.asker, "The company grew past 25 workers, so the requirement applies again.");
    expect(on).toMatchObject({ requestedApplies: true, status: "APPLIED", requestedByUserId: w.asker.userId, decidedByUserId: w.asker.userId });
    expect(await applies(w)).toBe(true);
    expect((await audits(w, "MINIMUM_WAGE_SETTING_SWITCHED_ON")).length).toBe(1);
  });
  it("is refused without the settings right, without a reason, and when it is already on", async () => {
    const w = await world();
    await expect(switchMinimumWageOn(w.asker, "The company grew past 25 workers, so it applies.")).rejects.toThrow(/already on/i);
    await db.organization.update({ where: { id: w.t.org.id }, data: { minimumWageApplies: false } });
    await expect(switchMinimumWageOn(w.auditor, "The company grew past 25 workers, so it applies.")).rejects.toThrow(/permission/);
    await expect(switchMinimumWageOn(w.payroll, "The company grew past 25 workers, so it applies.")).rejects.toThrow(/permission/);
    await expect(switchMinimumWageOn(w.asker, "no")).rejects.toThrow(/reason/i);
    expect(await applies(w)).toBe(false);
  });
});

describe("one company never sees or decides another's", () => {
  it("a request, a decision and the overview stay inside their own company (tenant isolation)", async () => {
    const a = await world();
    const b = await world();
    const r = await requestMinimumWageOff(a.asker, WHY);
    await expect(decideMinimumWageChange(b.admin1, r.id, "APPROVE", "Approving a request from another company.")).rejects.toThrow(/not found/i);
    expect(await applies(a)).toBe(true);
    expect(await applies(b)).toBe(true);
    const ob = await minimumWageSettingOverview(b.asker);
    expect(ob.pending).toBeNull();
    expect(ob.history).toHaveLength(0);
    const oa = await minimumWageSettingOverview(a.asker);
    expect(oa.pending?.id).toBe(r.id);
    expect(oa.applies).toBe(true);
  });
});

describe("what the overview tells each person", () => {
  it("says what the setting is, what waits, who may act, and keeps the history newest first", async () => {
    const w = await world();
    expect(await minimumWageSettingOverview(w.asker)).toMatchObject({ applies: true, pending: null, canRequest: true, canApprove: true });
    expect(await minimumWageSettingOverview(w.platform)).toMatchObject({ canRequest: true, canApprove: false });
    expect(await minimumWageSettingOverview(w.auditor)).toMatchObject({ canRequest: false, canApprove: false });
    const r = await requestMinimumWageOff(w.asker, WHY);
    await decideMinimumWageChange(w.admin1, r.id, "APPROVE", "Seen the adviser's letter; approved for this company only.");
    await switchMinimumWageOn(w.asker, "The company grew past 25 workers, so the requirement applies again.");
    const o = await minimumWageSettingOverview(w.admin1);
    expect(o.history.map((h) => [h.requestedApplies, h.status])).toEqual([[true, "APPLIED"], [false, "APPLIED"]]);
  });
});

describe("the database refuses what the service refuses (the migration's own checks)", () => {
  const row = (orgId: string, over: Record<string, unknown> = {}) => ({ organizationId: orgId, requestedApplies: false, reason: WHY, requestedBy: "A", requestedByUserId: "u-asker", ...over });
  const decided = { status: "APPLIED" as const, decidedBy: "B", decidedByUserId: "u-approver", decidedAt: new Date(), decisionReason: NO };

  it("a reason of fewer than 20 characters, on a request or on a decision", async () => {
    const t = await isolatedOrg();
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id, { reason: "short" }) })).rejects.toThrow();
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id, { ...decided, decisionReason: "short" }) })).rejects.toThrow();
    expect(await db.minimumWageSettingChange.count({ where: { organizationId: t.org.id } })).toBe(0);
  });
  it("a decided request with no decider, or a waiting one that already has a decider", async () => {
    const t = await isolatedOrg();
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id, { status: "APPLIED" }) })).rejects.toThrow();
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id, { decidedBy: "B", decidedByUserId: "u-approver" }) })).rejects.toThrow();
  });
  it("the person who asked to switch it OFF deciding it themselves", async () => {
    const t = await isolatedOrg();
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id, { ...decided, decidedByUserId: "u-asker" }) })).rejects.toThrow();
    expect((await db.minimumWageSettingChange.create({ data: row(t.org.id, decided) })).status).toBe("APPLIED");
  });
  it("two requests waiting at the same time for one company, but one each for different companies", async () => {
    const t = await isolatedOrg();
    const u = await isolatedOrg();
    await db.minimumWageSettingChange.create({ data: row(t.org.id) });
    await expect(db.minimumWageSettingChange.create({ data: row(t.org.id) })).rejects.toThrow();
    expect((await db.minimumWageSettingChange.create({ data: row(u.org.id) })).status).toBe("REQUESTED");
  });
});
