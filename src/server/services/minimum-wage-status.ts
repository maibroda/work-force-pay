import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { describeMinimumWageRule } from "@/lib/minimum-wage-view";
import type { RuleVerdict } from "@/lib/rule-verification";
import { assertCan, db } from "./_base";
import { minimumWageRuleInForce, minimumWageRuleToInput, minimumWageVerdictFor } from "./minimum-wage-rules";

/**
 * What the company's "Minimum wage" page reads (bulk onboarding 3b, slice 1b-D2; docs/plans/minimum-wage-1b-d-screens.md): whether the requirement applies, the rule in force on a day and the next one, and
 * whether that rule is exactly what HR and Finance signed in the bureau's library, by whom and when. It only READS, and it changes nothing about whether a payroll may run: the gate asks for the minimum wage
 * only from slice 1b-C (which now uses the same minimumWageAsInForce and releaseFactsOf, so this page and the gate cannot disagree). Everything is scoped to the company in context; there is no company argument, so one company cannot ask for another's.
 */
export interface MinimumWageStatus {
  /** The company's own setting: false means the requirement has been switched off (through the second-person flow). */
  applies: boolean;
  /** The company is a client of a bureau, so there is a library to verify against. */
  bureauClient: boolean;
  /** The company IS a bureau, so the rule is verified against its OWN library (plan docs/plans/bureau-own-company-gate.md): the same library the gate reads. */
  ownLibrary: boolean;
  onDate: string;
  current: { id: string; version: string; effectiveFrom: string; effectiveTo: string | null; description: ReturnType<typeof describeMinimumWageRule> } | null;
  next: { version: string; effectiveFrom: string } | null;
  /** Whether the rule in force is verified, and by whom: null when there is no rule in force or no bureau to verify against. */
  verdict: RuleVerdict | null;
}

export async function minimumWageStatus(ctx: Ctx, onDate: string = iso(new Date())): Promise<MinimumWageStatus> {
  assertCan(ctx, "payroll.view");
  const date = new Date(`${onDate}T00:00:00Z`);
  const [org, current, next] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { minimumWageApplies: true, bureauOrganizationId: true, isBureau: true } }),
    minimumWageRuleInForce(db, ctx.orgId, date),
    db.minimumWageRule.findFirst({ where: { organizationId: ctx.orgId, effectiveFrom: { gt: date } }, orderBy: [{ effectiveFrom: "asc" }, { createdAt: "desc" }, { id: "desc" }], select: { version: true, effectiveFrom: true } }),
  ]);

  let verdict: RuleVerdict | null = null;
  // the library that applies is the same one the gate uses: the company's bureau, or its own when it is the bureau
  const ownLibrary = !org.bureauOrganizationId && org.isBureau;
  const libraryOwnerId = org.bureauOrganizationId ?? (ownLibrary ? ctx.orgId : null);
  if (current && libraryOwnerId) verdict = await minimumWageVerdictFor(db, libraryOwnerId, current);

  return {
    applies: org.minimumWageApplies,
    bureauClient: Boolean(org.bureauOrganizationId),
    ownLibrary,
    onDate,
    current: current ? { id: current.id, version: current.version, effectiveFrom: iso(current.effectiveFrom), effectiveTo: current.effectiveTo ? iso(current.effectiveTo) : null, description: describeMinimumWageRule(minimumWageRuleToInput(current)) } : null,
    next: next ? { version: next.version, effectiveFrom: iso(next.effectiveFrom) } : null,
    verdict,
  };
}
