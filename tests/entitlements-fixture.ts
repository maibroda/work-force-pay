import { randomUUID } from "node:crypto";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import { CATALOGUE_VERSION, type PlanKey } from "@/lib/entitlements/catalogue";
import { checkPlan } from "@/lib/entitlements/resolve";
import { organizationsWithoutSubscription } from "@/server/services/entitlement-switch";

/** How many companies go into one set of inserts: well inside the database's limit on values in one statement. */
const CHUNK = 200;

/**
 * Gives every company in the test database that has no subscription one (the plan with payroll only), so the module switch may be turned on: `setMode` refuses while any company has none, and
 * the other test files leave thousands of such companies behind. Returns how many it gave one to; a second call finds none and does nothing.
 *
 * WHY NOT `ensureSubscription` FOR EACH: that is what this used to do, and it took about 60 to 110 ms per company (67 s for 3,500 on one run, 169 s for 1,500 on a busier one), because each one is
 * several round trips and ends with an entry in the audit log, whose writes queue behind each other (eight at a time was only 2.3 times faster). Late in a long run that is over a test's 120 s
 * limit (known issue KI-1). So the leftover companies get the same three kinds of row `ensureSubscription` writes (the subscription, its modules, its CREATED history entry) in a few bulk inserts,
 * and NOT the audit-log entry: nothing reads a leftover company's audit log. `tests/integration/entitlements-fixture.test.ts` pins that the rows are identical to the real ones, so this cannot drift.
 * Use `ensureSubscription` for any company a test is actually about.
 */
export async function giveEveryCompanyASubscription(by: Ctx, planKey: PlanKey = "payroll_essentials"): Promise<number> {
  const { modules } = checkPlan(planKey, []);
  const lacking = await organizationsWithoutSubscription();
  const now = new Date();
  for (let i = 0; i < lacking.length; i += CHUNK) {
    const chunk = lacking.slice(i, i + CHUNK).map((o) => ({ organizationId: o.id, subscriptionId: randomUUID() }));
    // an explicit limit: the default 5 s was passed by a batch of 500 on a busy machine (the inserts fire the history table's guard trigger per row)
    await db.$transaction(async (tx) => {
      await tx.subscription.createMany({ data: chunk.map((c) => ({ id: c.subscriptionId, organizationId: c.organizationId, planKey, catalogueVersion: CATALOGUE_VERSION, employeeLimit: null, crmUserLimit: null, createdBy: by.name })) });
      await tx.subscriptionModule.createMany({ data: chunk.flatMap((c) => modules.map((k) => ({ organizationId: c.organizationId, subscriptionId: c.subscriptionId, moduleKey: k, source: "PLAN" as const, startsOn: now }))) });
      await tx.subscriptionEvent.createMany({
        data: chunk.map((c) => ({ organizationId: c.organizationId, subscriptionId: c.subscriptionId, kind: "CREATED", reason: "test", byUserId: by.userId, byName: by.name, detail: { plan: planKey, modules, employeeLimit: null, crmUserLimit: null } })),
      });
    }, { timeout: 120_000 });
  }
  return lacking.length;
}
