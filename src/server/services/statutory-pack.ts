/**
 * The Nigeria 2026 starter pack: staged as DRAFT and UNVERIFIED, activated by a person (docs/plans/nigeria-2026-draft-pack.md).
 *
 * LOADING puts the pack's figures, each with its source, into StatutoryPackDraft for ONE company. No payroll or verification lookup reads that table, so a draft can never decide any pay.
 * It is never run when a company is created. It is safe to run twice (nothing is added or changed the second time).
 *
 * ACTIVATING a draft creates the real rule through the EXISTING audited creator (so every effective-date, gap and overlap check there still applies), after the person has said which rule it will
 * end-date, who checked the figures, on what date, and against what source. For PAYE the creator saves a switched-off draft that goes live only after HR and Finance verify it in the bureau's
 * statutory rule library: that is the existing authorised verification workflow, not a new one. A client of a bureau never loads a pack: its rules reach it from the bureau's library.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { PACK_CODE, PACK_KINDS, PACK_KIND_NAMES, packDraftFor, nigeria2026Pack, type PackDraftDef, type PackKind } from "@/lib/payroll/packs/ng-2026";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { payeSetupState } from "./paye-setup";
import { createEmployerCostRule, createPayrollRule, createPensionRule, createTaxRuleVersion } from "./statutory";

const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function assertMayHoldPack(ctx: Ctx) {
  const org = await db.organization.findUnique({ where: { id: ctx.orgId }, select: { bureauOrganizationId: true, bureauOrganization: { select: { name: true } } } });
  if (!org) throw new BusinessError("Company not found.");
  if (org.bureauOrganizationId)
    throw new BusinessError(`Statutory rules for this company are published by ${org.bureauOrganization?.name ?? "your bureau"} from its rule library, so the starter pack is not loaded here.`);
}

/** Stages the pack's drafts for the caller's company. Idempotent: a draft already there is left exactly as it is. */
export async function loadNigeria2026Pack(ctx: Ctx) {
  assertCan(ctx, "settings.manage");
  await assertMayHoldPack(ctx);
  const have = new Set((await db.statutoryPackDraft.findMany({ where: { organizationId: ctx.orgId, packCode: PACK_CODE }, select: { kind: true } })).map((r) => r.kind));
  const created: PackKind[] = [];
  await db.$transaction(async (tx) => {
    for (const d of nigeria2026Pack()) {
      if (have.has(d.kind)) continue;
      await tx.statutoryPackDraft.create({ data: { organizationId: ctx.orgId, packCode: PACK_CODE, kind: d.kind, status: "DRAFT", payload: d as unknown as object, loadedBy: ctx.name, loadedByUserId: ctx.userId } });
      created.push(d.kind);
    }
    if (created.length) await logAudit(ctx, { action: "STATUTORY_PACK_LOADED", entity: "Organization", entityId: ctx.orgId, newValue: { pack: PACK_CODE, kinds: created, status: "DRAFT, unverified" } }, tx);
  });
  return { created, alreadyLoaded: PACK_KINDS.filter((k) => have.has(k)) };
}

export type PackRow = {
  kind: PackKind;
  name: string;
  status: "DRAFT" | "ACTIVATED";
  draft: PackDraftDef;
  loadedBy: string;
  loadedAt: Date;
  verifiedBy: string | null;
  verifiedOn: Date | null;
  verifiedSource: string | null;
  activatedRuleId: string | null;
  /** The rules in force that activating this draft would end-date (the day before it starts). */
  wouldEndDate: Array<{ label: string; from: string }>;
};

/** What a company holds of the pack, with what activating each draft would change. Read-only. */
export async function listPackDrafts(ctx: Ctx): Promise<PackRow[]> {
  assertCan(ctx, "payroll.view");
  const rows = await db.statutoryPackDraft.findMany({ where: { organizationId: ctx.orgId, packCode: PACK_CODE } });
  const out: PackRow[] = [];
  for (const kind of PACK_KINDS) {
    const r = rows.find((x) => x.kind === kind);
    if (!r) continue;
    out.push({
      kind,
      name: PACK_KIND_NAMES[kind],
      status: r.status as "DRAFT" | "ACTIVATED",
      draft: r.payload as unknown as PackDraftDef,
      loadedBy: r.loadedBy,
      loadedAt: r.loadedAt,
      verifiedBy: r.verifiedBy,
      verifiedOn: r.verifiedOn,
      verifiedSource: r.verifiedSource,
      activatedRuleId: r.activatedRuleId,
      wouldEndDate: r.status === "DRAFT" ? await openRules(ctx.orgId, kind) : [],
    });
  }
  return out;
}

/** The rules of this kind in force with no end date: the creator ends them the day before the new one starts. */
async function openRules(orgId: string, kind: PackKind): Promise<Array<{ label: string; from: string }>> {
  const where = { organizationId: orgId, effectiveTo: null };
  if (kind === "TAX") return (await db.taxRule.findMany({ where: { ...where, active: true } })).map((r) => ({ label: `PAYE ${r.code} version ${r.version}`, from: iso(r.effectiveFrom) }));
  if (kind === "PENSION") return (await db.pensionRule.findMany({ where })).map((r) => ({ label: `pension rule version ${r.version}`, from: iso(r.effectiveFrom) }));
  if (kind === "PAYROLL") return (await db.payrollRule.findMany({ where })).map((r) => ({ label: `payroll rule version ${r.version}`, from: iso(r.effectiveFrom) }));
  return (await db.employerCostRule.findMany({ where })).map((r) => ({ label: `employer cost rule version ${r.version}`, from: iso(r.effectiveFrom) }));
}

const entryNumber = z.coerce.number().finite().min(0);
export const activateSchema = z.object({
  kind: z.enum(["TAX", "PENSION", "PAYROLL", "EMPLOYER_COST"]),
  /** Who checked the figures against the source. */
  verifiedBy: z.string().trim().min(3, "Say who checked the figures."),
  /** The day they checked them (not in the future). */
  verifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date the figures were checked."),
  /** What they checked them against: the Act, the circular, the adviser's schedule. */
  source: z.string().trim().min(10, "Say what the figures were checked against (the Act, circular or adviser's schedule)."),
  /** Tick to accept that existing rules in force will be end-dated the day before this one starts. */
  confirmEndDates: z.boolean().optional(),
  /** Payroll rule only: tick to confirm the proposals (30-day basis, 1.5 times, the one-third cap, 8-hour fallback). */
  confirmProposals: z.boolean().optional(),
  /** The values the pack does not supply (see the draft's needsEntry). */
  entries: z.record(z.string(), z.unknown()).optional(),
});

/** Turns one draft into the real rule, through the existing creator, and records who verified it. */
export async function activatePackDraft(ctx: Ctx, raw: z.input<typeof activateSchema>) {
  assertCan(ctx, "settings.manage");
  const v = activateSchema.parse(raw);
  await assertMayHoldPack(ctx);
  if (v.verifiedOn > iso(new Date())) throw new BusinessError("The date the figures were checked cannot be in the future.");
  const row = await db.statutoryPackDraft.findUnique({ where: { organizationId_packCode_kind: { organizationId: ctx.orgId, packCode: PACK_CODE, kind: v.kind } } });
  if (!row) throw new BusinessError("This draft has not been loaded. Load the starter pack first.");
  if (row.status !== "DRAFT") throw new BusinessError("This draft has already been used to create a rule.");
  const def = row.payload as unknown as PackDraftDef;

  const ending = await openRules(ctx.orgId, v.kind);
  if (ending.length && !v.confirmEndDates)
    throw new BusinessError(`Creating this rule ends ${ending.map((e) => `the ${e.label} (in force since ${e.from})`).join(" and ")} the day before ${def.effectiveFrom}. Confirm that, or leave the draft.`);
  if (v.kind === "PAYROLL" && !v.confirmProposals) throw new BusinessError("The payroll rule's values are proposals: confirm them for your company before creating the rule.");
  const entered: Record<string, number> = {};
  for (const n of def.needsEntry) {
    const parsed = entryNumber.safeParse(v.entries?.[n.field]);
    if (!parsed.success || v.entries?.[n.field] === "" || v.entries?.[n.field] === undefined) throw new BusinessError(`Enter ${n.label}: the starter pack does not supply it.`);
    entered[n.field] = parsed.data;
  }

  let ruleId: string;
  if (v.kind === "TAX") {
    const state = await payeSetupState(ctx);
    if (state.kind === "ACTIVE_EXISTS") throw new BusinessError("This company already has an active PAYE rule. Add a new version in the ordinary way, using the starter pack's figures as your reference.");
    if (state.kind === "UNSUPPORTED") throw new BusinessError("PAYE rules come from a bureau's statutory rule library, and this company is neither a bureau nor a bureau's client, so a PAYE rule cannot be created here.");
    if (state.kind === "CLIENT") throw new BusinessError(`PAYE rules for this company are published by ${state.bureauName} from its rule library.`);
    ruleId = (await createTaxRuleVersion(ctx, { ...(def.input as object), draft: true } as never)).id; // switched off until HR and Finance verify it in the library
  } else if (v.kind === "PENSION") ruleId = (await createPensionRule(ctx, def.input as never)).id;
  else if (v.kind === "EMPLOYER_COST") ruleId = (await createEmployerCostRule(ctx, def.input as never)).id;
  else ruleId = (await createPayrollRule(ctx, { ...(def.input as object), ...entered } as never)).id;

  await db.$transaction(async (tx) => {
    await tx.statutoryPackDraft.update({
      where: { id: row.id },
      data: { status: "ACTIVATED", verifiedBy: v.verifiedBy, verifiedOn: day(v.verifiedOn), verifiedSource: v.source, activatedAt: new Date(), activatedByUserId: ctx.userId, activatedRuleId: ruleId },
    });
    await logAudit(
      ctx,
      {
        action: "STATUTORY_PACK_ACTIVATED",
        entity: "StatutoryPackDraft",
        entityId: row.id,
        newValue: { pack: PACK_CODE, kind: v.kind, ruleId, verifiedBy: v.verifiedBy, verifiedOn: v.verifiedOn, source: v.source, endDated: ending.map((e) => e.label), enteredFields: Object.keys(entered) },
      },
      tx,
    );
  });
  return { ruleId, goesLiveOnlyAfterLibraryVerification: v.kind === "TAX" };
}

export { packDraftFor };

/** Whether this company may hold the pack at all (a bureau's client does not: its rules come from the bureau's library). Read-only. */
export async function packAvailability(ctx: Ctx): Promise<{ available: true } | { available: false; reason: string }> {
  assertCan(ctx, "payroll.view");
  try {
    await assertMayHoldPack(ctx);
    return { available: true };
  } catch (e) {
    if (e instanceof BusinessError) return { available: false, reason: e.message };
    throw e;
  }
}
