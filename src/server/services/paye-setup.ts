/**
 * The guided first PAYE setup (docs/plans/first-paye-setup.md). The checks and the sample month are the pure src/lib/payroll/paye-setup.ts; the only write is the DRAFT, made through the
 * ordinary audited PAYE creator, switched off. Nothing here switches a rule on: that happens only when the rule is published after HR and Finance have both signed it.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { previewPaye, validatePayeSetup, RELIEF_KIND_LIST, type PayeSetupInput, type PreviewResult, type SetupIssue } from "@/lib/payroll/paye-setup";
import { assertCan, BusinessError, db } from "./_base";
import { createTaxRuleVersion } from "./statutory";

const optNum = z.number().nullable().optional();
export const payeSetupSchema = z.object({
  code: z.string(),
  name: z.string(),
  version: z.string(),
  legalBasis: z.string(),
  effectiveFrom: z.string(),
  bands: z.array(z.object({ lowerBound: z.number(), upperBound: z.number().nullable(), rate: z.number() })),
  reliefs: z.array(z.object({ code: z.string(), name: z.string(), type: z.enum(RELIEF_KIND_LIST as [string, ...string[]]), rate: optNum, amount: optNum, cap: optNum })),
  exemptions: z.array(z.object({ code: z.string(), description: z.string(), annualGrossCeiling: z.number() })),
  payeDueDay: optNum,
  annualReturnMonth: optNum,
  annualReturnDay: optNum,
  latePenaltyPct: optNum,
});
const toInput = (raw: unknown): PayeSetupInput => {
  const v = payeSetupSchema.parse(raw);
  return { ...v, reliefs: v.reliefs as PayeSetupInput["reliefs"], payeDueDay: v.payeDueDay ?? null, annualReturnMonth: v.annualReturnMonth ?? null, annualReturnDay: v.annualReturnDay ?? null, latePenaltyPct: v.latePenaltyPct ?? null };
};

export type DraftInfo = {
  ruleId: string;
  version: string;
  effectiveFrom: Date;
  legalBasis: string | null;
  release: { id: string; status: string; signed: Array<{ slot: string; name: string }> } | null;
};
export type PayeSetupState =
  | { kind: "ACTIVE_EXISTS" }
  | { kind: "CLIENT"; bureauName: string }
  | { kind: "UNSUPPORTED" }
  | { kind: "READY"; draft: DraftInfo | null };

/** Who the guided setup is for: the bureau (or a company marked as one) that has no active PAYE rule. Read-only. */
export async function payeSetupState(ctx: Ctx): Promise<PayeSetupState> {
  assertCan(ctx, "payroll.view");
  const org = await db.organization.findUnique({ where: { id: ctx.orgId }, select: { isBureau: true, bureauOrganizationId: true, bureauOrganization: { select: { name: true } } } });
  if (!org) throw new BusinessError("Company not found.");
  if ((await db.taxRule.count({ where: { organizationId: ctx.orgId, active: true } })) > 0) return { kind: "ACTIVE_EXISTS" };
  if (org.bureauOrganizationId) return { kind: "CLIENT", bureauName: org.bureauOrganization?.name ?? "your bureau" };
  if (!org.isBureau) return { kind: "UNSUPPORTED" };
  const rule = await db.taxRule.findFirst({ where: { organizationId: ctx.orgId, active: false }, orderBy: { createdAt: "desc" }, select: { id: true, version: true, effectiveFrom: true, legalBasis: true } });
  if (!rule) return { kind: "READY", draft: null };
  const rel = await db.ruleRelease.findFirst({ where: { bureauOrganizationId: ctx.orgId, kind: "TAX", ruleId: rule.id, status: { not: "WITHDRAWN" } }, orderBy: { createdAt: "desc" }, include: { verifications: true } });
  return {
    kind: "READY",
    draft: { ruleId: rule.id, version: rule.version, effectiveFrom: rule.effectiveFrom, legalBasis: rule.legalBasis, release: rel ? { id: rel.id, status: rel.status, signed: rel.verifications.map((v) => ({ slot: v.slot, name: v.verifierName })) } : null },
  };
}

async function assertSetupAllowed(ctx: Ctx) {
  assertCan(ctx, "settings.manage");
  const s = await payeSetupState(ctx);
  if (s.kind === "ACTIVE_EXISTS") throw new BusinessError("This company already has an active PAYE rule. Add a new version in the ordinary way.");
  if (s.kind === "CLIENT") throw new BusinessError(`PAYE rules for this company are published by ${s.bureauName} from its rule library, so they cannot be set up here.`);
  if (s.kind === "UNSUPPORTED") throw new BusinessError("PAYE rules come from a bureau's statutory rule library, and this company is neither a bureau nor a bureau's client, so they cannot be set up here.");
  if (s.draft?.release) throw new BusinessError(`A draft PAYE rule (version ${s.draft.version}) is already with HR and Finance for verification. Finish or withdraw it first.`);
}

/** Step 4: what is wrong with the schedule typed in. Writes nothing. */
export async function checkPayeSetup(ctx: Ctx, raw: unknown): Promise<{ errors: SetupIssue[]; warnings: SetupIssue[] }> {
  await assertSetupAllowed(ctx);
  const input = toInput(raw);
  const existing = await db.taxRule.findMany({ where: { organizationId: ctx.orgId }, select: { code: true, version: true } });
  return validatePayeSetup(input, existing);
}

const sampleSchema = z.object({ regularTaxable: z.number(), irregularTaxable: z.number(), employeePension: z.number(), basic: z.number(), annualRent: z.number().nullable().optional() });

/** Step 5: a sample month worked by the payroll's own exact function. Refused while the schedule has errors. Writes nothing; the sample is invented by the person typing it. */
export async function previewPayeSetup(ctx: Ctx, raw: unknown, sample: unknown): Promise<PreviewResult> {
  const { errors } = await checkPayeSetup(ctx, raw);
  if (errors.length) throw new BusinessError("Fix the problems in the schedule before previewing it.");
  try {
    return previewPaye(toInput(raw), sampleSchema.parse(sample));
  } catch (e) {
    if (e instanceof z.ZodError) throw e;
    throw new BusinessError(e instanceof Error ? e.message : "The sample could not be worked.");
  }
}

/** Step 6: saves the schedule as a DRAFT (switched off, so the payroll cannot use it) through the ordinary audited creator. It goes live only after HR and Finance verify it. */
export async function saveDraftPaye(ctx: Ctx, raw: unknown) {
  const { errors } = await checkPayeSetup(ctx, raw);
  if (errors.length) throw new BusinessError(`The schedule cannot be saved yet: ${errors.map((e) => e.message).join(" ")}`);
  const i = toInput(raw);
  return createTaxRuleVersion(ctx, {
    code: i.code.trim(),
    name: i.name.trim(),
    version: i.version.trim(),
    legalBasis: i.legalBasis.trim(),
    effectiveFrom: i.effectiveFrom,
    payeDueDay: i.payeDueDay,
    annualReturnMonth: i.annualReturnMonth,
    annualReturnDay: i.annualReturnDay,
    latePenaltyPct: i.latePenaltyPct,
    bands: i.bands,
    reliefs: i.reliefs.map((r) => ({ ...r, code: r.code.trim(), name: r.name.trim(), rate: r.rate ?? null, amount: r.amount ?? null, cap: r.cap ?? null })),
    exemptions: i.exemptions.map((x) => ({ ...x, code: x.code.trim(), description: x.description.trim() })),
    draft: true,
  });
}
