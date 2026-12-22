import { koboFromNaira } from "@/lib/money-exact";
import { Exact } from "@/lib/exact-fraction";
import { minimumWageFinding, type MinimumWageFinding } from "@/lib/payroll/minimum-wage-check";
import type { EngineResult } from "@/lib/payroll/engine";
import { computeComponentsExact, type ComponentOverride } from "@/lib/payroll/structure";
import { db } from "./_base";
import { minimumWageRuleInForce, minimumWageRuleToInput, minimumWageVerdictFor } from "./minimum-wage-rules";

/**
 * The pay-run warning for pay below the statutory minimum wage (docs/plans/minimum-wage-pay-warning.md; the founder's answers of 2026-12-17).
 *
 * `minimumWagePayCheckFor` is called ONCE for a regular calculation. It reads, scoped to the one company: whether the company still asks for the minimum wage, the rule in force on the period's last day,
 * whether that rule is exactly what HR and Finance signed (the same read the company's Minimum wage page uses), and the state of each of the company's sites. It returns null (no check at all) when the
 * requirement is switched off or no rule is in force, and otherwise a function that judges one person's finished result. It reads only; it changes no pay and writes nothing.
 */
export interface MinimumWagePerson {
  employeeId: string;
  /** For example "EMP-000012 Ada Test". */
  label: string;
  categoryCode: string | null;
  /** The person's own salary overrides, as the engine used them, so the counted components are the ones the person is paid. */
  overrides: ComponentOverride[];
}

export type MinimumWagePayCheck = (person: MinimumWagePerson, result: EngineResult) => MinimumWageFinding | null;

export async function minimumWagePayCheckFor(orgId: string, periodEnd: Date): Promise<MinimumWagePayCheck | null> {
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { minimumWageApplies: true, bureauOrganizationId: true, isBureau: true } });
  if (!org?.minimumWageApplies) return null;
  const row = await minimumWageRuleInForce(db, orgId, periodEnd);
  if (!row) return null;
  const rule = minimumWageRuleToInput(row);
  // the library is the company's bureau, or its OWN when it is the bureau (the same one the gate and the Minimum wage page read, #423); a company with neither has no library to verify against, so its figure is unverified and the warning says so (answer 4)
  const libraryOwnerId = org.bureauOrganizationId ?? (org.isBureau ? orgId : null);
  const verified = libraryOwnerId ? (await minimumWageVerdictFor(db, libraryOwnerId, row)).verified : false;
  const stateOf = new Map((await db.beat.findMany({ where: { organizationId: orgId }, select: { id: true, state: true } })).map((b) => [b.id, b.state]));

  return (person, result) => {
    // the pay judged is the full-month rate of the site where the person was paid for most days; a person paid only by the hour has none (the hourly minimum-pay warning covers them)
    const monthly = result.segments.filter((s) => !s.hourly);
    const main = monthly.reduce<(typeof monthly)[number] | null>((best, s) => (!best || s.paidDays > best.paidDays ? s : best), null);
    if (!main || main.rate.monthlyGross <= 0) return null;
    const rateKobo = koboFromNaira(main.rate.monthlyGross, "The monthly gross");
    // the full-month components, only when the rule names the ones that count: the same calculation the engine makes, for a whole month, with the person's own overrides
    const components = rule.countedComponents.length
      ? computeComponentsExact(main.rate.structure, rateKobo, Exact.int(1), person.overrides, {}).map((c) => ({ code: c.code, kobo: c.amount.round() }))
      : null;
    const sites = new Map<string, { name: string; state: string | null }>();
    for (const s of result.segments) if (s.beatId && !sites.has(s.beatId)) sites.set(s.beatId, { name: s.beatName, state: stateOf.get(s.beatId) ?? null });
    return minimumWageFinding({ employeeId: person.employeeId, label: person.label, rule, verified, category: person.categoryCode, rateKobo, components, sites: [...sites.values()] });
  };
}
