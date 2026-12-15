import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { minimumWageFingerprint } from "@/lib/minimum-wage";
import { describeMinimumWageRule } from "@/lib/minimum-wage-view";
import { assessRules, type ReleaseFact, type RuleVerdict } from "@/lib/rule-verification";
import { assertCan, db } from "./_base";
import { minimumWageRuleInForce, minimumWageRuleToInput } from "./minimum-wage-rules";

/**
 * What the company's "Minimum wage" page reads (bulk onboarding 3b, slice 1b-D2; docs/plans/minimum-wage-1b-d-screens.md): whether the requirement applies, the rule in force on a day and the next one, and
 * whether that rule is exactly what HR and Finance signed in the bureau's library, by whom and when. It only READS, and it changes nothing about whether a payroll may run: the gate asks for the minimum wage
 * only from slice 1b-C. Everything is scoped to the company in context; there is no company argument, so one company cannot ask for another's.
 */
export interface MinimumWageStatus {
  /** The company's own setting: false means the requirement has been switched off (through the second-person flow). */
  applies: boolean;
  /** The company is a client of a bureau, so there is a library to verify against. */
  bureauClient: boolean;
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
    db.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { minimumWageApplies: true, bureauOrganizationId: true } }),
    minimumWageRuleInForce(db, ctx.orgId, date),
    db.minimumWageRule.findFirst({ where: { organizationId: ctx.orgId, effectiveFrom: { gt: date } }, orderBy: { effectiveFrom: "asc" }, select: { version: true, effectiveFrom: true } }),
  ]);

  let verdict: RuleVerdict | null = null;
  if (current && org.bureauOrganizationId) {
    const releases = await db.ruleRelease.findMany({ where: { bureauOrganizationId: org.bureauOrganizationId, kind: "MINIMUM_WAGE" }, include: { verifications: true } });
    const facts: ReleaseFact[] = releases.map((r) => ({
      kind: r.kind,
      version: r.version,
      checksum: r.checksum,
      status: r.status,
      signatures: r.verifications.map((v) => ({ slot: v.slot, name: v.verifierName, at: v.createdAt, checksum: v.checksum })),
    }));
    const input = minimumWageRuleToInput(current);
    verdict =
      assessRules({ MINIMUM_WAGE: { kind: "MINIMUM_WAGE", label: `Minimum wage (pay floor) v${current.version}`, version: current.version, fingerprint: minimumWageFingerprint(input) } }, facts, ["MINIMUM_WAGE"])[0] ?? null;
  }

  return {
    applies: org.minimumWageApplies,
    bureauClient: Boolean(org.bureauOrganizationId),
    onDate,
    current: current ? { id: current.id, version: current.version, effectiveFrom: iso(current.effectiveFrom), effectiveTo: current.effectiveTo ? iso(current.effectiveTo) : null, description: describeMinimumWageRule(minimumWageRuleToInput(current)) } : null,
    next: next ? { version: next.version, effectiveFrom: iso(next.effectiveFrom) } : null,
    verdict,
  };
}
