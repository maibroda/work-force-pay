import type { Prisma } from "@prisma/client";
import { iso } from "@/lib/dates";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { db, type Tx } from "./_base";

/**
 * Reading the statutory minimum wage a company holds (bulk onboarding 3b, slice 1b-B; docs/plans/minimum-wage-verified-gate.md). Entering, signing and publishing it is the rule library
 * (rule-library.ts); this file only reads, so the payroll gate (slice 1b-C) and the onboarding check can use it without importing the library. Every read is scoped to one company.
 */
export type MinimumWageRow = Prisma.MinimumWageRuleGetPayload<{ include: { stateAmounts: true } }>;

/** A stored rule as the pure code sees it: amounts as exact text to the kobo, dates as YYYY-MM-DD. This is what is fingerprinted, so the fingerprint of a copy equals the master's. */
export function minimumWageRuleToInput(row: MinimumWageRow): MinimumWageRuleInput {
  return {
    version: row.version,
    effectiveFrom: iso(row.effectiveFrom),
    jurisdiction: row.jurisdiction,
    monthlyAmount: row.monthlyAmount.toFixed(2),
    stateAmounts: row.stateAmounts.map((s) => ({ state: s.state, monthlyAmount: s.monthlyAmount.toFixed(2) })),
    countedComponents: row.countedComponents,
    componentsConfirmed: row.componentsConfirmed,
    categories: row.categories,
    exemptionsNote: row.exemptionsNote,
  };
}

/** The company's own minimum wage rule in force on a date (the last day of a version counts), or null when it holds none. The version that started latest wins, as for the other rules. */
export async function minimumWageRuleInForce(client: Tx | typeof db, orgId: string, date: Date): Promise<MinimumWageRow | null> {
  return client.minimumWageRule.findFirst({
    where: { organizationId: orgId, effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] },
    include: { stateAmounts: true },
    orderBy: { effectiveFrom: "desc" },
  });
}
