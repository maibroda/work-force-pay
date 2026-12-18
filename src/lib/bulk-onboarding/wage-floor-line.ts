/**
 * The one line on an upload's page that says what the wage-floor check covered (docs/plans/minimum-wage-onboarding-warning.md, section 3.5). Pure. It exists so a guard the check could not compare
 * (no contract rate held yet, a rule that names counted components, no rule in force) never looks like a pass: the numbers are stated, not left to be inferred from the absence of warnings.
 */
import type { WageFloorSummary } from "./validate";

const guards = (n: number) => `${n} guard${n === 1 ? "" : "s"}`;

export function wageFloorLine(s: WageFloorSummary | null | undefined): string | null {
  if (!s) return null;
  if (s.state === "OFF") return "Minimum wage: not checked, because this company has switched the requirement off.";
  if (s.state === "NO_RULE") return "Minimum wage: not checked, because this company holds no minimum wage rule.";
  const parts = [`Minimum wage: ${guards(s.compared)} compared with the floor, ${s.warned} below it.`];
  if (s.noRate) parts.push(`${guards(s.noRate)} could not be compared because no contract rate is held yet for their client and grade (the pay-run warning checks them at the first payroll).`);
  if (s.components) parts.push(`${guards(s.components)} ${s.components === 1 ? "was" : "were"} not checked because the rule names the pay components that count (the pay-run warning checks them at the first payroll).`);
  if (s.noRule) parts.push(`${guards(s.noRule)} ${s.noRule === 1 ? "has" : "have"} no minimum wage rule in force on the day judged.`);
  if (s.existing) parts.push(`${guards(s.existing)} ${s.existing === 1 ? "is" : "are"} already in the company and ${s.existing === 1 ? "was" : "were"} skipped.`);
  if (s.left) parts.push(`${guards(s.left)} ${s.left === 1 ? "has" : "have"} left and ${s.left === 1 ? "was" : "were"} skipped.`);
  return parts.join(" ");
}
