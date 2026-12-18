/**
 * Legal governance, PIECE G3 (docs/plans/legal-governance-g3-explain-back.md): what a company has CONFIGURED for the settings its policies govern, read so it can be compared with the values a review approved (src/lib/policy-values.ts says how).
 *
 * Read for ONE company, never written. The scope the comparison covers is every place the company pays under: the leave policy (sick days, the waiting period); every payroll rule version in force today or later (leave pay, averaging, the cap on
 * deductions: an old version that ended before today is history); and, for the leave pay percentage, every contract rate in force today or later that sets its own percentage. A rule version made later counts too, so a change is seen before it takes effect.
 */
import { d, iso, newestStartFirst } from "@/lib/dates";
import type { PolicyRef } from "@/lib/policy-register";
import { checkValues, POLICY_VALUE_FIELDS, type ActualSources, type ApprovedValues, type Scalar, type ValuesCheck } from "@/lib/policy-values";
import { POLICY_REFS } from "@/lib/policy-register";
import { DEFAULT_SICK_DAYS_PER_YEAR } from "@/lib/sick-leave";
import { db, type Tx } from "./_base";

type Client = Tx | typeof db;

type LeaveKey = "sickDaysPerYear" | "eligibilityMonths";
/** What the leave policy holds for a company that has not saved one yet (the database defaults). */
const LEAVE_DEFAULTS: Record<LeaveKey, number> = { sickDaysPerYear: DEFAULT_SICK_DAYS_PER_YEAR, eligibilityMonths: 12 };

const today = () => d(iso(new Date()));
const notEndedBefore = (t: Date) => ({ OR: [{ effectiveTo: null }, { effectiveTo: { gte: t } }] });
const scalar = (v: unknown): Scalar | null => (v === null || v === undefined ? null : typeof v === "number" || typeof v === "boolean" || typeof v === "string" ? v : Number(v));

/** Where each setting of the policy is configured for the company, with its value there. */
export async function configuredSources(ref: PolicyRef, orgId: string, client: Client = db): Promise<ActualSources> {
  const fields = POLICY_VALUE_FIELDS[ref];
  const out: ActualSources = {};
  for (const f of fields) out[f.key] = [];
  if (!fields.length) return out;
  const t = today();
  if (ref === "P1" || ref === "P4") {
    const leave = await client.leavePolicy.findUnique({ where: { organizationId: orgId } });
    for (const f of fields) {
      const k = f.key as LeaveKey;
      out[f.key].push({ where: leave ? "the leave policy" : "the leave policy (none saved yet: the default applies)", value: leave ? leave[k] : LEAVE_DEFAULTS[k] });
    }
    return out;
  }
  // P2, P3, P6: the payroll rule versions that are in force today or later
  const rules = await client.payrollRule.findMany({ where: { organizationId: orgId, ...notEndedBefore(t) }, orderBy: { effectiveFrom: "asc" } });
  for (const r of rules) {
    const where = `payroll rule ${r.version}${r.effectiveFrom > t ? ` (from ${iso(r.effectiveFrom)})` : ""}`;
    for (const f of fields) out[f.key].push({ where, value: scalar((r as unknown as Record<string, unknown>)[f.key]) });
  }
  if (ref === "P2") {
    const rates = await client.contractRate.findMany({
      where: { organizationId: orgId, hourlyLeavePct: { not: null }, ...notEndedBefore(t) },
      include: { contract: { select: { contractNumber: true } }, category: { select: { name: true } } },
      orderBy: [{ contractId: "asc" }, { effectiveFrom: "asc" }],
    });
    for (const x of rates) out.hourlyLeavePct.push({ where: `contract rate ${x.contract.contractNumber}, ${x.category.name}`, value: scalar(x.hourlyLeavePct) });
  }
  return out;
}

/** The values the company has in force TODAY for the policy's settings (the payroll rule in force, the leave policy), to pre-fill the form the recorder confirms. A setting with nothing in force is left out. */
export async function configuredValuesFor(ref: PolicyRef, orgId: string, client: Client = db): Promise<Partial<ApprovedValues>> {
  const fields = POLICY_VALUE_FIELDS[ref];
  const out: Partial<ApprovedValues> = {};
  if (!fields.length) return out;
  const t = today();
  if (ref === "P1" || ref === "P4") {
    const leave = await client.leavePolicy.findUnique({ where: { organizationId: orgId } });
    for (const f of fields) out[f.key] = leave ? leave[f.key as LeaveKey] : LEAVE_DEFAULTS[f.key as LeaveKey];
    return out;
  }
  const rule = await client.payrollRule.findFirst({ where: { organizationId: orgId, effectiveFrom: { lte: t }, ...notEndedBefore(t) }, orderBy: newestStartFirst() });
  if (!rule) return out;
  for (const f of fields) {
    const v = scalar((rule as unknown as Record<string, unknown>)[f.key]);
    if (v !== null) out[f.key] = v;
  }
  return out;
}

/** The comparison of each policy's approved values (null where the latest review approved nothing) with what the company has configured. */
export async function valuesChecksFor(orgId: string, approved: Partial<Record<PolicyRef, ApprovedValues | null>>, client: Client = db): Promise<Partial<Record<PolicyRef, ValuesCheck>>> {
  const out: Partial<Record<PolicyRef, ValuesCheck>> = {};
  for (const ref of POLICY_REFS) out[ref] = checkValues(ref, approved[ref] ?? null, await configuredSources(ref, orgId, client));
  return out;
}
