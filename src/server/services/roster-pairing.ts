import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import {
  checkPairing,
  GENDER_LABEL,
  MAX_PAIRING_RULES_PER_SITE,
  PAIRING_ATTRIBUTE_LABEL,
  pairingChoiceKey,
  parsePairingChoice,
  validatePairingRule,
  type PairingAttribute,
  type PairingRule,
  type PairingWarning,
  type PersonAttributes,
} from "@/lib/roster-pairing";
import { fullName } from "@/lib/utils";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";

/**
 * Who must be together on a shift at a site (D3, slice 3c), and the pairing warnings on rosters that follow from it. Warnings are worked out when asked, from
 * the rosters as they are: nothing is stored about them, nothing is blocked and nothing is paid. Anyone who can see operations can read; whoever manages
 * operations adds and removes rules. Every query is for the caller's company only. The audit entry carries ids and the NAMES of the fields set, never a value.
 */
async function ownBeat(ctx: Ctx, beatId: string, tx: Tx = db) {
  const beat = await tx.beat.findFirst({ where: { id: beatId, organizationId: ctx.orgId }, select: { id: true, startDate: true, endDate: true } });
  if (!beat) throw new BusinessError("Site not found.");
  return beat;
}

/** The characteristics a rule can be about, as one list for a drop-down: "GENDER:FEMALE", "CATEGORY:<id>". */
async function choicesFor(ctx: Ctx, tx: Tx = db) {
  const categories = await tx.employeeCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const choices = [
    ...Object.entries(GENDER_LABEL).map(([value, label]) => ({ value: pairingChoiceKey("GENDER", value), label: `${PAIRING_ATTRIBUTE_LABEL.GENDER}: ${label}` })),
    ...categories.map((c) => ({ value: pairingChoiceKey("CATEGORY", c.id), label: `${PAIRING_ATTRIBUTE_LABEL.CATEGORY}: ${c.name}` })),
  ];
  return { choices, categoryName: new Map(categories.map((c) => [c.id, c.name])) };
}

export async function listPairingRules(ctx: Ctx, beatId: string) {
  assertCan(ctx, "operations.view");
  await ownBeat(ctx, beatId);
  const [rows, shifts, { choices, categoryName }] = await Promise.all([
    db.beatPairingRule.findMany({ where: { organizationId: ctx.orgId, beatId }, include: { shiftDefinition: { select: { code: true, active: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    db.shiftDefinition.findMany({ where: { organizationId: ctx.orgId, active: true }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
    choicesFor(ctx),
  ]);
  const say = (attribute: PairingAttribute, value: string) => `${PAIRING_ATTRIBUTE_LABEL[attribute]}: ${attribute === "GENDER" ? (GENDER_LABEL[value] ?? value) : (categoryName.get(value) ?? "(a category that no longer exists)")}`;
  return {
    rules: rows.map((r) => ({
      id: r.id,
      label: r.label,
      shiftCode: r.shiftDefinition?.code ?? null,
      shiftActive: r.shiftDefinition ? r.shiftDefinition.active : true,
      who: say(r.attribute, r.attributeValue),
      minOthers: r.minOthers,
      others: r.otherAttribute && r.otherValue ? say(r.otherAttribute, r.otherValue) : null,
    })),
    shifts,
    choices,
    max: MAX_PAIRING_RULES_PER_SITE,
  };
}

/** `who` and `others` are choices such as "GENDER:FEMALE" or "CATEGORY:<id>"; `others` empty means anyone; `shiftDefinitionId` empty means any shift. */
export async function addPairingRule(ctx: Ctx, beatId: string, raw: { label: string; shiftDefinitionId: string | null; who: string; minOthers: number; others: string | null }) {
  assertCan(ctx, "operations.manage");
  const who = parsePairingChoice(raw.who);
  if (!who) throw new BusinessError("Choose who the rule is about.");
  const others = raw.others ? parsePairingChoice(raw.others) : null;
  if (raw.others && !others) throw new BusinessError("Choose the kind of person needed, or leave it as anyone.");
  const label = raw.label.trim();
  const bad = validatePairingRule({ label, attribute: who.attribute, value: who.value, minOthers: raw.minOthers, otherAttribute: others?.attribute ?? null, otherValue: others?.value ?? null });
  if (bad) throw new BusinessError(bad);
  return db.$transaction(async (tx) => {
    const beat = await ownBeat(ctx, beatId, tx);
    if (raw.shiftDefinitionId) {
      const shift = await tx.shiftDefinition.findFirst({ where: { id: raw.shiftDefinitionId, organizationId: ctx.orgId }, select: { code: true, active: true } });
      if (!shift) throw new BusinessError("Shift not found.");
      if (!shift.active) throw new BusinessError(`The shift ${shift.code} is retired and cannot be used in a rule. Choose an active shift.`);
    }
    const categoryIds = [who, others].flatMap((x) => (x && x.attribute === "CATEGORY" ? [x.value] : []));
    if (categoryIds.length) {
      const found = await tx.employeeCategory.count({ where: { organizationId: ctx.orgId, id: { in: [...new Set(categoryIds)] } } });
      if (found !== new Set(categoryIds).size) throw new BusinessError("Employee category not found.");
    }
    if ((await tx.beatPairingRule.count({ where: { organizationId: ctx.orgId, beatId: beat.id } })) >= MAX_PAIRING_RULES_PER_SITE) {
      throw new BusinessError(`A site can have at most ${MAX_PAIRING_RULES_PER_SITE} pairing rules. Remove one first.`);
    }
    const row = await tx.beatPairingRule.create({
      data: {
        organizationId: ctx.orgId,
        beatId: beat.id,
        shiftDefinitionId: raw.shiftDefinitionId || null,
        label,
        attribute: who.attribute,
        attributeValue: who.value,
        minOthers: raw.minOthers,
        otherAttribute: others?.attribute ?? null,
        otherValue: others?.value ?? null,
        updatedBy: ctx.name,
      },
    });
    await logAudit(ctx, { action: "BEAT_PAIRING_RULE_ADDED", entity: "BeatPairingRule", entityId: row.id, newValue: { beatId: beat.id, fields: ["label", "shift", "who", "minOthers", "others"] } }, tx);
    return { id: row.id };
  });
}

export async function removePairingRule(ctx: Ctx, ruleId: string) {
  assertCan(ctx, "operations.manage");
  return db.$transaction(async (tx) => {
    const rule = await tx.beatPairingRule.findFirst({ where: { id: ruleId, organizationId: ctx.orgId }, select: { id: true, beatId: true } });
    if (!rule) throw new BusinessError("Rule not found.");
    await tx.beatPairingRule.delete({ where: { id: rule.id } });
    await logAudit(ctx, { action: "BEAT_PAIRING_RULE_REMOVED", entity: "BeatPairingRule", entityId: rule.id, oldValue: { beatId: rule.beatId, fields: ["rule"] } }, tx);
    return { id: rule.id };
  });
}

export interface PairingWarningRow extends PairingWarning {
  people: Array<{ employeeNumber: string; employeeName: string }>;
}

/**
 * Days and shifts of this roster where someone a rule is about does not have enough company. People are counted over EVERY roster of the site (draft,
 * published or locked) on the roster's days, once each. A site with no rules has no warnings.
 */
export async function computePairingWarnings(ctx: Ctx, rosterId: string, tx: Tx = db): Promise<PairingWarningRow[]> {
  const roster = await tx.roster.findFirst({ where: { id: rosterId, organizationId: ctx.orgId }, select: { beatId: true, startDate: true, endDate: true, beat: { select: { startDate: true, endDate: true } } } });
  if (!roster) throw new BusinessError("Roster not found.");
  const ruleRows = await tx.beatPairingRule.findMany({ where: { organizationId: ctx.orgId, beatId: roster.beatId } });
  if (!ruleRows.length) return [];
  const entries = await tx.rosterEntry.findMany({
    where: { organizationId: ctx.orgId, roster: { beatId: roster.beatId }, date: { gte: roster.startDate, lte: roster.endDate }, shiftDefinitionId: { not: null } },
    select: { employeeId: true, date: true, shiftDefinitionId: true, extraShiftDefinitionId: true },
  });
  if (!entries.length) return [];
  const [shifts, emps] = await Promise.all([
    tx.shiftDefinition.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(entries.flatMap((e) => [e.shiftDefinitionId as string, ...(e.extraShiftDefinitionId ? [e.extraShiftDefinitionId] : [])]))] } }, select: { id: true, code: true, active: true } }),
    tx.employee.findMany({ where: { organizationId: ctx.orgId, id: { in: [...new Set(entries.map((e) => e.employeeId))] } }, select: { id: true, employeeNumber: true, firstName: true, middleName: true, lastName: true, gender: true, categoryId: true } }),
  ]);
  const rules: PairingRule[] = ruleRows.map((r) => ({ id: r.id, label: r.label, shiftDefinitionId: r.shiftDefinitionId, attribute: r.attribute, value: r.attributeValue, minOthers: r.minOthers, otherAttribute: r.otherAttribute, otherValue: r.otherValue }));
  const attrs = new Map<string, PersonAttributes>(emps.map((e) => [e.id, { GENDER: e.gender, CATEGORY: e.categoryId }]));
  const who = new Map(emps.map((e) => [e.id, e]));
  return checkPairing({
    from: iso(roster.startDate),
    to: iso(roster.endDate),
    siteStart: roster.beat.startDate ? iso(roster.beat.startDate) : null,
    siteEnd: roster.beat.endDate ? iso(roster.beat.endDate) : null,
    rules,
    shifts,
    people: attrs,
    entries: entries.flatMap((e) => [{ employeeId: e.employeeId, date: iso(e.date), shiftDefinitionId: e.shiftDefinitionId }, ...(e.extraShiftDefinitionId ? [{ employeeId: e.employeeId, date: iso(e.date), shiftDefinitionId: e.extraShiftDefinitionId }] : [])]),
  }).map((w) => ({
    ...w,
    people: w.employeeIds
      .map((id) => ({ employeeNumber: who.get(id)?.employeeNumber ?? "", employeeName: who.get(id) ? fullName(who.get(id)!) : "" }))
      .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber)),
  }));
}
