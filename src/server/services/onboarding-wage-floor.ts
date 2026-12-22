import { iso } from "@/lib/dates";
import { toKobo } from "@/lib/money-exact";
import type { ReferenceData } from "@/lib/bulk-onboarding/validate";
import { db, type Tx } from "./_base";
import { minimumWageRuleToInput, minimumWageVerdictFor } from "./minimum-wage-rules";

/**
 * What the bulk onboarding check needs to warn about pay below the statutory minimum wage (docs/plans/minimum-wage-onboarding-warning.md; the founder's six answers of 2026-12-17).
 *
 * It READS, scoped to the one company: whether the company still asks for the minimum wage, every minimum wage version it holds (and whether HR and Finance signed each exactly as it stands,
 * the same read the company's Minimum wage page and the pay-run warning use), its contract rates with their operative shares, its job categories' codes and the state of each site it already has.
 * It writes nothing and decides nothing: the pure check (src/lib/bulk-onboarding/wage-floor.ts) does the comparing. A company that has switched the requirement off, or holds no rule, gets no
 * rates read at all.
 */
export async function loadWageFloorReference(orgId: string, tx: Tx | typeof db = db): Promise<NonNullable<ReferenceData["wageFloor"]>> {
  const empty = { rules: [], rates: [], categoryCodes: new Map<string, string>() };
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { minimumWageApplies: true, bureauOrganizationId: true, isBureau: true } });
  if (!org?.minimumWageApplies) return { applies: false, ...empty };
  const libraryOwnerId = org.bureauOrganizationId ?? (org.isBureau ? orgId : null);
  const ruleRows = await tx.minimumWageRule.findMany({ where: { organizationId: orgId }, include: { stateAmounts: true }, orderBy: { effectiveFrom: "asc" } });
  if (ruleRows.length === 0) return { applies: true, ...empty };

  const [rates, categories, beats] = await Promise.all([
    tx.contractRate.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        createdAt: true,
        agreedRate: true,
        operativeSharePct: true,
        effectiveFrom: true,
        effectiveTo: true,
        category: { select: { name: true } },
        contract: { select: { operativeSharePct: true, client: { select: { code: true } } } },
      },
    }),
    tx.employeeCategory.findMany({ where: { organizationId: orgId }, select: { code: true, name: true } }),
    tx.beat.findMany({ where: { organizationId: orgId }, select: { code: true, state: true } }),
  ]);

  const rules = [];
  for (const row of ruleRows) {
    // the library is the company's bureau, or its OWN when it is the bureau (the same one the gate and the Minimum wage page read, #423); a company with neither has no library to verify against, so its figure is unverified; the sentence says so
    const verified = libraryOwnerId ? (await minimumWageVerdictFor(tx, libraryOwnerId, row)).verified : false;
    rules.push({ effectiveFrom: iso(row.effectiveFrom), effectiveTo: row.effectiveTo ? iso(row.effectiveTo) : null, enteredAt: row.createdAt.toISOString(), id: row.id, rule: minimumWageRuleToInput(row), verified });
  }
  return {
    applies: true,
    rules,
    rates: rates.map((r) => ({
      clientCode: r.contract.client.code,
      gradeName: r.category.name,
      agreedRate: toKobo(r.agreedRate.toFixed(2)),
      // the rate's own share, else its contract's: the order the payroll's rate book uses
      sharePct: (r.operativeSharePct ?? r.contract.operativeSharePct).toFixed(2),
      effectiveFrom: iso(r.effectiveFrom),
      effectiveTo: r.effectiveTo ? iso(r.effectiveTo) : null,
      enteredAt: r.createdAt.toISOString(),
      id: r.id,
    })),
    categoryCodes: new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.code])),
    siteStates: new Map(beats.map((b) => [b.code.toUpperCase(), b.state])),
  };
}
