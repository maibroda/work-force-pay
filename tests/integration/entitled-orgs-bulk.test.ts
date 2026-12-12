import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import { effectiveModule } from "@/lib/entitlements/entry-modules";
import { decide } from "@/lib/entitlements/guard";
import { logger } from "@/lib/logger";
import { ensureSubscription, modulesOn, modulesOnMany } from "@/server/services/subscriptions";
import { entitledOrgs, setMode } from "@/server/services/entitlement-switch";
import { isolatedOrg, uid } from "../helpers";
import { giveEveryCompanyASubscription } from "../entitlements-fixture";

/**
 * docs/plans/entitled-orgs-batching.md: `entitledOrgs` used to read each company's subscription and modules one company at a time (two reads per company). It now reads them for all the
 * companies together. It must answer EXACTLY as before, so the old routine is kept here as the reference answer and the two are compared company by company, in every mode, with the same
 * companies, the same order, the same duplicates and the same log lines.
 */
const DAY = 86_400_000;
const platformOf = (orgId: string): Ctx => ({ userId: `${orgId}-su`, orgId, role: "SUPER_ADMIN", name: "Platform", email: "p@x.test", employeeId: null });

afterEach(async () => {
  await db.entitlementSwitch.deleteMany();
  vi.restoreAllMocks();
});

/** The routine as it was before the change (one company at a time through `modulesOn`): the reference answer. */
async function entitledOrgsOneByOne(orgIds: readonly string[], job: string): Promise<string[]> {
  const mod = effectiveModule("job", `/api/cron/${job}`);
  if (mod === "core" || mod === "bureau") return [...orgIds];
  const row = await db.entitlementSwitch.findUnique({ where: { moduleKey: mod } });
  if (!row || row.mode === "OFF") return [...orgIds];
  const out: string[] = [];
  for (const id of orgIds) {
    const d = decide({ modules: await modulesOn(id), modes: { [mod]: row.mode } }, mod);
    if (d.report) logger.warn("entitlement_would_refuse", { module: mod, kind: "job", entry: job, organizationId: id });
    if (d.allow) out.push(id);
  }
  return out;
}

/** What a run returned and the "would refuse" log lines it wrote (without the time). */
async function observe(run: () => Promise<string[]>) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const result = await run();
  const lines = warn.mock.calls
    .map((c) => {
      try {
        return JSON.parse(String(c[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((l): l is Record<string, unknown> => !!l && l.message === "entitlement_would_refuse")
    .map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== "time")));
  warn.mockRestore();
  return { result, lines };
}

/** Companies covering every case a company's modules can be in. */
async function world() {
  const now = Date.now();
  const make = async (addOns: string[]) => {
    const t = await isolatedOrg();
    await ensureSubscription(db, platformOf(t.org.id), t.org.id, { planKey: "payroll_essentials", addOns, reason: "test" });
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: t.org.id }, select: { id: true } });
    return { id: t.org.id, subscriptionId: sub.id };
  };
  const full = await make(["hr", "crm"]);
  const payrollOnly = await make([]);
  const ended = await make(["hr"]);
  await db.subscriptionModule.updateMany({ where: { subscriptionId: ended.subscriptionId, moduleKey: "hr" }, data: { startsOn: new Date(now - 2 * DAY), endsOn: new Date(now - DAY) } });
  const endsLater = await make(["hr"]); // still on today, ends tomorrow
  await db.subscriptionModule.updateMany({ where: { subscriptionId: endsLater.subscriptionId, moduleKey: "hr" }, data: { startsOn: new Date(now - 2 * DAY), endsOn: new Date(now + DAY) } });
  const future = await make([]); // hr starts tomorrow
  await db.subscriptionModule.create({ data: { organizationId: future.id, subscriptionId: future.subscriptionId, moduleKey: "hr", source: "ADD_ON", startsOn: new Date(now + DAY) } });
  const dup = await make(["hr"]); // two active rows for the same module
  await db.subscriptionModule.create({ data: { organizationId: dup.id, subscriptionId: dup.subscriptionId, moduleKey: "hr", source: "ADD_ON", startsOn: new Date(now - DAY) } });
  const unknown = await make([]); // a row whose key is not in the catalogue
  await db.subscriptionModule.create({ data: { organizationId: unknown.id, subscriptionId: unknown.subscriptionId, moduleKey: "no_such_module", source: "ADD_ON", startsOn: new Date(now - DAY) } });
  const by = platformOf(full.id);
  await giveEveryCompanyASubscription(by); // the switch cannot be turned on while any company has none
  return { full, payrollOnly, ended, endsLater, future, dup, unknown, by };
}

describe("entitledOrgs reads the subscriptions in bulk and answers exactly as before", () => {
  it("returns the same companies, in the same order, with the same duplicates and the same log lines, in OFF, REPORT and ENFORCE mode", async () => {
    const w = await world();
    const noSub = await isolatedOrg(); // made after the companies were subscribed: no subscription at all
    const ids = [w.full.id, w.payrollOnly.id, w.ended.id, w.endsLater.id, w.future.id, w.dup.id, w.unknown.id, noSub.org.id, w.full.id, w.payrollOnly.id, "no-such-company"];

    // the switch row is written directly: `setMode` (rightly) refuses to turn a module on while a company like noSub has no subscription, and this test is about what entitledOrgs answers
    const setHr = (mode: "REPORT" | "ENFORCE") => db.entitlementSwitch.upsert({ where: { moduleKey: "hr" }, create: { moduleKey: "hr", mode, updatedBy: "test" }, update: { mode } });
    const compare = async () => {
      const before = await observe(() => entitledOrgsOneByOne(ids, "hr-digest"));
      const now = await observe(() => entitledOrgs(ids, "hr-digest"));
      expect(now.result).toEqual(before.result);
      expect(now.lines).toEqual(before.lines);
      return now;
    };

    expect((await compare()).result).toEqual(ids); // OFF: every company
    await setHr("REPORT");
    const report = await compare();
    expect(report.result).toEqual(ids); // REPORT: every company, and a line for each that would be skipped
    expect(report.lines.map((l) => l.organizationId)).toEqual([w.payrollOnly.id, w.ended.id, w.future.id, w.unknown.id, noSub.org.id, w.payrollOnly.id, "no-such-company"]);
    await setHr("ENFORCE");
    const enforce = await compare();
    expect(enforce.result).toEqual([w.full.id, w.endsLater.id, w.dup.id, w.full.id]); // only those that have HR today, a company given twice twice
    expect(enforce.lines).toEqual([]);
  }, 120_000);

  it("answers for an empty list without reading anything", async () => {
    const w = await world();
    await setMode(w.by, "hr", "ENFORCE", "Test");
    const read = vi.spyOn(db.subscription, "findMany");
    expect(await entitledOrgs([], "hr-digest")).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  }, 120_000);

  it("gives modulesOnMany the same answer as modulesOn for every company, whatever the chunk size", async () => {
    const w = await world();
    const noSub = await isolatedOrg();
    const ids = [w.full.id, w.payrollOnly.id, w.ended.id, w.endsLater.id, w.future.id, w.dup.id, w.unknown.id, noSub.org.id, "no-such-company"];
    const at = new Date();
    const expected = new Map(await Promise.all(ids.map(async (id) => [id, await modulesOn(id, at)] as const)));
    for (const size of [1, 3, 4, 5000]) expect(await modulesOnMany([...ids, w.full.id], at, size), `chunk of ${size}`).toEqual(expected);
    expect(expected.get(w.full.id)).toContain("hr");
    expect(expected.get(w.ended.id)).not.toContain("hr");
    expect(expected.get(w.future.id)).not.toContain("hr");
    expect(expected.get(noSub.org.id)).toBeNull();
  }, 120_000);

  it("reads the subscription and module tables a fixed small number of times, not once or twice per company", async () => {
    const tag = uid();
    await db.organization.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ name: `Bulk ${tag}-${i}`, code: `B${tag}${i}` })) });
    const fifty = (await db.organization.findMany({ where: { code: { startsWith: `B${tag}` } }, select: { id: true } })).map((o) => o.id);
    expect(fifty).toHaveLength(50);
    const by = platformOf(fifty[0]);
    await giveEveryCompanyASubscription(by);
    await setMode(by, "hr", "ENFORCE", "Test");
    const reads = [vi.spyOn(db.subscription, "findUnique"), vi.spyOn(db.subscription, "findMany"), vi.spyOn(db.subscriptionModule, "findMany")];
    expect(await entitledOrgs(fifty, "hr-digest")).toEqual([]); // the plan has no HR
    const total = reads.reduce((n, spy) => n + spy.mock.calls.length, 0);
    expect(total).toBeLessThanOrEqual(2); // was 100 (two per company)
  }, 120_000);
});
