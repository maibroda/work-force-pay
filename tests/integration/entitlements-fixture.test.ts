import { afterEach, describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import { organizationsWithoutSubscription, setMode } from "@/server/services/entitlement-switch";
import { ensureSubscription, modulesOn } from "@/server/services/subscriptions";
import { isolatedOrg, uid } from "../helpers";
import { giveEveryCompanyASubscription } from "../entitlements-fixture";

/**
 * `giveEveryCompanyASubscription` is a shortcut for the test files that need every company in the test database to have a subscription (so the module switch may be turned on): it writes the
 * same subscription, module and history rows as `ensureSubscription` in a few bulk inserts, because one company at a time is too slow late in a long run (known issue KI-1). These tests pin
 * that the shortcut gives exactly what the real function gives, so the two cannot drift apart.
 */
const platformOf = (orgId: string): Ctx => ({ userId: `${orgId}-su`, orgId, role: "SUPER_ADMIN", name: "Platform", email: "p@x.test", employeeId: null });

afterEach(async () => {
  await db.entitlementSwitch.deleteMany();
});

const shape = async (orgId: string) => {
  const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId }, include: { modules: true, events: true } });
  return {
    planKey: sub.planKey,
    catalogueVersion: sub.catalogueVersion,
    employeeLimit: sub.employeeLimit,
    crmUserLimit: sub.crmUserLimit,
    status: sub.status,
    modules: sub.modules.map((m) => ({ moduleKey: m.moduleKey, source: m.source, ended: m.endsOn, readOnlyUntil: m.readOnlyUntil })).sort((a, b) => a.moduleKey.localeCompare(b.moduleKey)),
    events: sub.events.map((e) => ({ kind: e.kind, reason: e.reason, detail: e.detail })),
  };
};

describe("giving every company a subscription in bulk", () => {
  it("writes the same subscription, modules and history entry as ensureSubscription", async () => {
    const real = await isolatedOrg();
    const by = platformOf(real.org.id);
    await ensureSubscription(db, by, real.org.id, { planKey: "payroll_essentials", reason: "test" });
    const bulk = await isolatedOrg(); // no subscription yet
    expect(await giveEveryCompanyASubscription(by)).toBeGreaterThanOrEqual(1);
    expect(await shape(bulk.org.id)).toEqual(await shape(real.org.id));
    expect(await modulesOn(bulk.org.id)).toEqual(await modulesOn(real.org.id));
  });

  it("leaves no company without a subscription, so the switch can be turned on, and a second call does nothing", async () => {
    const t = await isolatedOrg();
    const by = platformOf(t.org.id);
    const extra = await db.organization.create({ data: { name: `Extra ${uid()}`, code: `X${uid()}` } });
    expect(await giveEveryCompanyASubscription(by)).toBeGreaterThanOrEqual(2);
    expect(await organizationsWithoutSubscription()).toEqual([]);
    expect(await db.subscriptionEvent.count({ where: { organizationId: extra.id, kind: "CREATED" } })).toBe(1);
    expect(await giveEveryCompanyASubscription(by)).toBe(0);
    await expect(setMode(by, "hr", "ENFORCE", "Test")).resolves.toBeUndefined(); // refused while any company has no subscription
  });

  it("does not touch a company that already has a subscription", async () => {
    const t = await isolatedOrg();
    const by = platformOf(t.org.id);
    await ensureSubscription(db, by, t.org.id, { planKey: "hr_payroll", reason: "test" });
    const before = await shape(t.org.id);
    await giveEveryCompanyASubscription(by);
    expect(await shape(t.org.id)).toEqual(before);
  });
});
