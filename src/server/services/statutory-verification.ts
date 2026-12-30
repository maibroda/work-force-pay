/**
 * The gate for rule 3: payroll for a production client is stopped while a required statutory rule is unverified.
 *
 * A "production client" is a client of a bureau whose engagement is ACTIVE. For such a client, the PAYE, pension and employer-contribution rules in force on
 * the period's end date, the statutory minimum wage (the pay floor) while the requirement applies to the company (slice 1b-C, docs/plans/minimum-wage-gate-1b-c.md),
 * and the NHF rate while the payroll would take it (docs/plans/rule-approval-record.md),
 * must each be exactly what HR and Finance both signed in the bureau's Statutory Rule Library (src/lib/rule-verification.ts says what
 * "exactly" means). The check is made when a payroll is calculated, when a supplementary payroll is created, and when a payroll is submitted, approved and
 * locked, so a rule changed after the calculation cannot slip through. Every block is written to the audit log. There is no override: to unblock a payroll,
 * verify the rule in the library.
 *
 * A company with NO bureau that has been marked as a production company is stopped as well (closed door, plan gap 1): there is no library to verify against, and there is no override.
 * The bureau's own company is verified against its OWN library and is stopped while it is marked as a production company (docs/plans/bureau-own-company-gate.md).
 * Clients still onboarding, a bureau's own company that is not marked production, and organizations that are not bureau clients and not marked production are not stopped. A client that is onboarding is
 * told plainly on the payroll page which rules are not yet verified.
 */
import type { Ctx } from "@/lib/auth/context";
import { iso, newestStartFirst } from "@/lib/dates";
import { assessRules, MINIMUM_WAGE_SWITCH_OFF_HINT, NO_BUREAU_LIBRARY_MESSAGE, releaseFactsOf, requiredKindsFor, type InForceRule, type RuleKind, type RuleVerdict } from "@/lib/rule-verification";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { minimumWageAsInForce, minimumWageRuleInForce } from "./minimum-wage-rules";
import { fingerprintOf, labelOf, type Master } from "./rule-library";

export type VerificationStep = "calculate" | "supplementary" | "submit" | "approve" | "lock";

const STEP_TEXT: Record<VerificationStep, string> = {
  calculate: "This payroll can't be calculated",
  supplementary: "A supplementary payroll can't be created",
  submit: "This payroll can't be submitted for approval",
  approve: "This payroll can't be approved",
  lock: "This payroll can't be locked",
};

export interface StatutoryVerification {
  /** The organization is a client of a bureau (otherwise there is no library to check against). */
  bureauClient: boolean;
  /** The organization IS a bureau, so its rules are verified in its own Statutory Rule Library (plan docs/plans/bureau-own-company-gate.md). It is stopped only while marked as a production company. */
  ownLibrary: boolean;
  /** The organization has no bureau but has been marked as a production company: there is no library to verify its rules against, so payroll is stopped (plan docs/plans/minimum-wage-standalone-gaps.md, gap 1). */
  noLibrary: boolean;
  /** The statutory minimum wage is among the required rules for this company (it is switched off only through the two-person flow). */
  minimumWageApplies: boolean;
  /** An unverified rule stops payroll for this organization. */
  gated: boolean;
  verdicts: RuleVerdict[];
  unverified: RuleVerdict[];
}

/** The rule in force on the date for each required kind, as the payroll itself selects it. */
export async function inForceRules(client: Tx | typeof db, orgId: string, date: Date, kinds: readonly RuleKind[]): Promise<Partial<Record<RuleKind, InForceRule>>> {
  const window = { effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] };
  const [tax, pension, employer, minimumWage, payroll] = await Promise.all([
    client.taxRule.findFirst({ where: { organizationId: orgId, active: true, ...window }, include: { bands: true, reliefs: true, exemptions: true }, orderBy: newestStartFirst() }),
    client.pensionRule.findFirst({ where: { organizationId: orgId, ...window }, orderBy: newestStartFirst() }),
    client.employerCostRule.findFirst({ where: { organizationId: orgId, ...window }, orderBy: newestStartFirst() }),
    kinds.includes("MINIMUM_WAGE") ? minimumWageRuleInForce(client, orgId, date) : Promise.resolve(null),
    kinds.includes("NHF") ? client.payrollRule.findFirst({ where: { organizationId: orgId, ...window }, orderBy: newestStartFirst() }) : Promise.resolve(null),
  ]);
  const out: Partial<Record<RuleKind, InForceRule>> = {};
  const add = (m: Master) => (out[m.kind] = { kind: m.kind, label: labelOf(m), version: m.row.version, fingerprint: fingerprintOf(m) });
  if (tax) add({ kind: "TAX", row: tax });
  if (pension) add({ kind: "PENSION", row: pension });
  if (employer) add({ kind: "EMPLOYER_COST", row: employer });
  // the same fact the company's Minimum wage page reads, so the two cannot disagree
  if (minimumWage) out.MINIMUM_WAGE = minimumWageAsInForce(minimumWage);
  if (payroll) add({ kind: "NHF", row: payroll });
  return out;
}

/**
 * Whether a payroll on this date would take NHF from anyone: the rate in force is above zero and someone on the payroll has chosen to contribute. A person who left in the month of
 * the date is still paid that month, so counts; a person not yet activated (onboarding) is not paid, so does not.
 */
export async function nhfApplies(client: Tx | typeof db, orgId: string, date: Date): Promise<boolean> {
  const rule = await client.payrollRule.findFirst({
    where: { organizationId: orgId, effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] },
    select: { nhfEmployeeRatePct: true },
    orderBy: newestStartFirst(),
  });
  if (!rule || !rule.nhfEmployeeRatePct.gt(0)) return false;
  const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const contributor = await client.employee.findFirst({
    where: { organizationId: orgId, nhfContributes: true, status: { not: "ONBOARDING" }, OR: [{ status: { notIn: ["TERMINATED", "RESIGNED", "EXITED"] } }, { exitDate: { gte: monthStart } }] },
    select: { id: true },
  });
  return Boolean(contributor);
}

/** Whether the organization is gated, and which of its required rules in force on the date are verified. */
export async function statutoryVerification(client: Tx | typeof db, orgId: string, date: Date): Promise<StatutoryVerification> {
  const org = await client.organization.findUnique({ where: { id: orgId }, select: { bureauOrganizationId: true, minimumWageApplies: true, isProduction: true, isBureau: true, engagement: { select: { status: true } } } });
  // the library that applies: the company's bureau, or its OWN when it is the bureau (its own rule tables are the master set that HR and Finance sign, and its own payroll reads those same rows)
  const ownLibrary = !org?.bureauOrganizationId && Boolean(org?.isBureau);
  const libraryOwnerId = org?.bureauOrganizationId ?? (ownLibrary ? orgId : null);
  if (!org || !libraryOwnerId) {
    // closed door: a company with no bureau that is not a bureau, marked as production by a platform administrator, has nothing to be verified against
    const noLibrary = Boolean(org?.isProduction);
    return { bureauClient: false, ownLibrary: false, noLibrary, minimumWageApplies: org?.minimumWageApplies ?? true, gated: noLibrary, verdicts: [], unverified: [] };
  }
  // PAYE, pension and employer contributions always; the minimum wage while the requirement applies to this company; NHF while the payroll would take it
  const kinds = requiredKindsFor({ minimumWageApplies: org.minimumWageApplies, nhfApplies: await nhfApplies(client, orgId, date) });
  const [rules, releases] = await Promise.all([
    inForceRules(client, orgId, date, kinds),
    client.ruleRelease.findMany({ where: { bureauOrganizationId: libraryOwnerId, kind: { in: [...kinds] } }, include: { verifications: true } }),
  ]);
  const verdicts = assessRules(rules, releaseFactsOf(releases), kinds);
  // a client is stopped while its engagement is ACTIVE; the bureau's own company while it is marked as a production company
  const gated = ownLibrary ? org.isProduction : org.engagement?.status === "ACTIVE";
  return { bureauClient: !ownLibrary, ownLibrary, noLibrary: false, minimumWageApplies: org.minimumWageApplies, gated, verdicts, unverified: verdicts.filter((v) => !v.verified) };
}

/**
 * Stops the step if the organization is a production client and a required rule is unverified. Call it BEFORE opening a transaction, so the audit entry
 * for the block is kept. Throws a BusinessError that names the rule and says how to fix it.
 */
export async function enforceVerifiedRules(ctx: Ctx, date: Date, step: VerificationStep): Promise<void> {
  const v = await statutoryVerification(db, ctx.orgId, date);
  if (!v.gated) return;
  if (v.noLibrary) {
    await logAudit(ctx, { action: "PAYROLL_BLOCKED_UNVERIFIED_RULES", entity: "Organization", entityId: ctx.orgId, newValue: { step, onDate: iso(date), reason: "NO_BUREAU_LIBRARY", rules: [] } });
    throw new BusinessError(`${STEP_TEXT[step]}. ${NO_BUREAU_LIBRARY_MESSAGE}`);
  }
  if (!v.unverified.length) return;
  await logAudit(ctx, {
    action: "PAYROLL_BLOCKED_UNVERIFIED_RULES",
    entity: "Organization",
    entityId: ctx.orgId,
    newValue: { step, onDate: iso(date), rules: v.unverified.map((u) => ({ kind: u.kind, label: u.label, reason: u.reason })) },
  });
  throw new BusinessError(
    `${STEP_TEXT[step]} because a statutory rule has not been verified. ${v.unverified.map((u) => `${u.label}: ${u.reason}`).join(" ")} HR and Finance must verify it in the bureau's Statutory Rule Library; then try again.${v.unverified.some((u) => u.kind === "MINIMUM_WAGE") ? ` ${MINIMUM_WAGE_SWITCH_OFF_HINT}` : ""}`,
  );
}

/** The approval record of one rule version: what was put forward for exactly what the rule holds now, and who signed it. */
export interface RuleRecord {
  source: string;
  jurisdiction: string | null;
  category: string | null;
  status: "PROPOSED" | "VERIFIED" | "PUBLISHED" | "WITHDRAWN";
  proposedBy: string;
  proposedAt: Date;
  reviewers: Array<{ slot: "HR" | "FINANCE"; name: string; at: Date }>;
}

export interface RuleReviewStatus {
  /** The NHF rate shows as NHF_RATE, because it is one figure of the payroll rule and not a rule of its own. */
  kind: Exclude<RuleKind, "NHF"> | "NHF_RATE";
  id: string;
  version: string;
  verified: boolean;
  label: "Verified" | "Awaiting Professional Review";
  signedBy: RuleVerdict["signedBy"];
  /** Null when nobody has put forward what the rule holds now. */
  record: RuleRecord | null;
}

/**
 * Where every rule version of this company stands (docs/plans/unverified-rule-label.md, part 1): Verified when HR and Finance have signed exactly what it holds, by the same fingerprint the
 * payroll gate uses, otherwise Awaiting Professional Review. A label only: it stops nothing. The NHF rate sits in the payroll rule and is signed on its own; a rate of zero takes nothing and has nothing to sign.
 */
export async function ruleReviewStatuses(ctx: Ctx): Promise<RuleReviewStatus[]> {
  assertCan(ctx, "payroll.view");
  const organizationId = ctx.orgId;
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { bureauOrganizationId: true, isBureau: true } });
  const libraryOwnerId = org?.bureauOrganizationId ?? (org?.isBureau ? organizationId : null);
  const [tax, pension, employer, minimumWage, payroll, releases] = await Promise.all([
    db.taxRule.findMany({ where: { organizationId }, include: { bands: true, reliefs: true, exemptions: true } }),
    db.pensionRule.findMany({ where: { organizationId } }),
    db.employerCostRule.findMany({ where: { organizationId } }),
    db.minimumWageRule.findMany({ where: { organizationId }, include: { stateAmounts: true } }),
    db.payrollRule.findMany({ where: { organizationId } }),
    libraryOwnerId ? db.ruleRelease.findMany({ where: { bureauOrganizationId: libraryOwnerId }, include: { verifications: true } }) : Promise.resolve([]),
  ]);
  const facts = releaseFactsOf(releases);
  // the record shown is the release for exactly what the rule holds now: the signed one first, then one waiting, then a withdrawn one; the newest among equals
  const rank = { PUBLISHED: 3, VERIFIED: 3, PROPOSED: 2, WITHDRAWN: 1 } as const;
  const recordFor = (kind: RuleKind, fingerprint: string): RuleRecord | null => {
    const [r] = releases.filter((x) => x.kind === kind && x.checksum === fingerprint).sort((a, b) => rank[b.status] - rank[a.status] || b.createdAt.getTime() - a.createdAt.getTime());
    if (!r) return null;
    return {
      source: r.source,
      jurisdiction: r.jurisdiction,
      category: r.category,
      status: r.status,
      proposedBy: r.proposedBy,
      proposedAt: r.createdAt,
      reviewers: r.verifications.filter((v) => v.checksum === r.checksum).map((v) => ({ slot: v.slot, name: v.verifierName, at: v.createdAt })),
    };
  };
  const masters: Array<{ id: string; master: Master }> = [
    ...tax.map((row) => ({ id: row.id, master: { kind: "TAX", row } as Master })),
    ...pension.map((row) => ({ id: row.id, master: { kind: "PENSION", row } as Master })),
    ...employer.map((row) => ({ id: row.id, master: { kind: "EMPLOYER_COST", row } as Master })),
    ...minimumWage.map((row) => ({ id: row.id, master: { kind: "MINIMUM_WAGE", row } as Master })),
    ...payroll.map((row) => ({ id: row.id, master: { kind: "NHF", row } as Master })),
  ];
  return masters.map(({ id, master }): RuleReviewStatus => {
    const rule = { kind: master.kind, label: labelOf(master), version: master.row.version, fingerprint: fingerprintOf(master) };
    const [verdict] = assessRules({ [master.kind]: rule }, facts, [master.kind]);
    const kind = master.kind === "NHF" ? ("NHF_RATE" as const) : master.kind;
    return { kind, id, version: rule.version, verified: verdict.verified, label: verdict.verified ? "Verified" : "Awaiting Professional Review", signedBy: verdict.signedBy, record: recordFor(master.kind, rule.fingerprint) };
  });
}

/** What the payroll page shows for a period: whether the client is gated and which rules are verified, by whom and when. */
export async function statutoryStatus(ctx: Ctx, periodId: string) {
  assertCan(ctx, "payroll.view");
  const period = await db.payrollPeriod.findFirst({ where: { id: periodId, organizationId: ctx.orgId }, select: { id: true, name: true, endDate: true } });
  if (!period) throw new BusinessError("Payroll period not found.");
  return { period, ...(await statutoryVerification(db, ctx.orgId, period.endDate)) };
}
