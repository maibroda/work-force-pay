/**
 * Pairing warnings on rosters (D3, slice 3c). Pure functions of what they are given: they read nothing and change nothing, and they only ever WARN.
 * Nothing here blocks saving, publishing or locking, and nothing here pays anyone.
 *
 * A pairing rule says: IF a person with a characteristic (for example gender = female, or category = trainee) is planned on a shift at the site, THEN the same
 * shift on the same day must also have at least N other people, optionally people with a second characteristic (for example category = supervisor).
 * "Together" means the same shift (the same shift code) at the site on the same day; a shift counts on the day it STARTS. People are counted once, over EVERY
 * roster of the site, and a person is never their own company. A rule is set for one shift or for any shift. Retired shifts, days off, days outside the
 * roster and days outside the site's own start and end dates are ignored. A site with no rules has no warnings.
 *
 * The characteristic is chosen from a short fixed list (PAIRING_ATTRIBUTES), so the rule is not tied to gender: a further characteristic is one more entry.
 * The warning names the rule's label and the shift, never a person's characteristic.
 */
export const PAIRING_ATTRIBUTES = ["GENDER", "CATEGORY"] as const;
export type PairingAttribute = (typeof PAIRING_ATTRIBUTES)[number];
export const PAIRING_ATTRIBUTE_LABEL: Record<PairingAttribute, string> = { GENDER: "Gender", CATEGORY: "Employee category" };
export const GENDER_VALUES = ["MALE", "FEMALE"] as const;
export const GENDER_LABEL: Record<string, string> = { MALE: "Male", FEMALE: "Female" };
export const MAX_PAIRING_RULES_PER_SITE = 20;
export const MAX_PAIRING_OTHERS = 50;
export const MAX_PAIRING_LABEL = 80;

export interface PairingRule {
  id: string;
  label: string;
  /** Null = any shift */
  shiftDefinitionId: string | null;
  attribute: PairingAttribute;
  value: string;
  minOthers: number;
  otherAttribute: PairingAttribute | null;
  otherValue: string | null;
}
/** What is known about a person, by characteristic. A missing or null entry means unknown: the person never sets a rule off and never counts as "of the kind". */
export type PersonAttributes = Partial<Record<PairingAttribute, string | null>>;
export interface PairingShift {
  id: string;
  code: string;
  active: boolean;
}
export interface PairingEntry {
  employeeId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Null for a day off set on purpose. */
  shiftDefinitionId: string | null;
}
export interface PairingWarning {
  kind: "PAIRING";
  date: string;
  shiftDefinitionId: string;
  shiftCode: string;
  ruleId: string;
  ruleLabel: string;
  /** The people who set the rule off and do not have enough company. */
  employeeIds: string[];
  message: string;
}

const people = (n: number) => (n === 1 ? "person" : "people");

export function checkPairing(input: {
  /** YYYY-MM-DD, the days of the roster being checked */
  from: string;
  to: string;
  /** The site's own start and end dates, when it has them (YYYY-MM-DD). */
  siteStart?: string | null;
  siteEnd?: string | null;
  rules: PairingRule[];
  shifts: PairingShift[];
  people: ReadonlyMap<string, PersonAttributes>;
  /** Entries of EVERY roster of the site that fall on the days checked. */
  entries: PairingEntry[];
}): PairingWarning[] {
  if (!input.rules.length) return [];
  const shiftById = new Map(input.shifts.map((s) => [s.id, s]));
  const groups = new Map<string, { date: string; shiftId: string; members: Set<string> }>();
  for (const e of input.entries) {
    if (!e.shiftDefinitionId || !shiftById.get(e.shiftDefinitionId)?.active) continue;
    if (e.date < input.from || e.date > input.to) continue;
    if ((input.siteStart && e.date < input.siteStart) || (input.siteEnd && e.date > input.siteEnd)) continue;
    const key = `${e.date}|${e.shiftDefinitionId}`;
    if (!groups.has(key)) groups.set(key, { date: e.date, shiftId: e.shiftDefinitionId, members: new Set() });
    groups.get(key)!.members.add(e.employeeId);
  }
  const out: PairingWarning[] = [];
  const has = (id: string, attribute: PairingAttribute, value: string) => input.people.get(id)?.[attribute] === value;
  for (const g of groups.values()) {
    const shift = shiftById.get(g.shiftId)!;
    for (const r of input.rules) {
      if (r.shiftDefinitionId && r.shiftDefinitionId !== g.shiftId) continue;
      const short: string[] = [];
      for (const p of g.members) {
        if (!has(p, r.attribute, r.value)) continue;
        let others = 0;
        for (const o of g.members) if (o !== p && (!r.otherAttribute || (r.otherValue !== null && has(o, r.otherAttribute, r.otherValue)))) others++;
        if (others < r.minOthers) short.push(p);
      }
      if (!short.length) continue;
      short.sort();
      const kind = r.otherAttribute ? " of the kind the rule asks for" : "";
      out.push({
        kind: "PAIRING",
        date: g.date,
        shiftDefinitionId: shift.id,
        shiftCode: shift.code,
        ruleId: r.id,
        ruleLabel: r.label,
        employeeIds: short,
        message: `${r.label}: ${short.length} ${people(short.length)} on ${shift.code} ${short.length === 1 ? "has" : "have"} fewer than ${r.minOthers} other ${people(r.minOthers)}${kind} with them.`,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.shiftCode.localeCompare(b.shiftCode) || a.ruleLabel.localeCompare(b.ruleLabel));
}

/** "GENDER:FEMALE" or "CATEGORY:<id>" (one drop-down holds both the characteristic and its value). Null when it is not one of the characteristics. */
export function parsePairingChoice(choice: string): { attribute: PairingAttribute; value: string } | null {
  const at = choice.indexOf(":");
  if (at <= 0) return null;
  const attribute = choice.slice(0, at);
  const value = choice.slice(at + 1);
  if (!value || !(PAIRING_ATTRIBUTES as readonly string[]).includes(attribute)) return null;
  return { attribute: attribute as PairingAttribute, value };
}
export const pairingChoiceKey = (attribute: PairingAttribute, value: string) => `${attribute}:${value}`;

const knownValue = (attribute: string, value: string | null): string | null => {
  if (!(PAIRING_ATTRIBUTES as readonly string[]).includes(attribute)) return "Choose who the rule is about.";
  if (!value) return "Choose who the rule is about.";
  if (attribute === "GENDER" && !(GENDER_VALUES as readonly string[]).includes(value)) return "Gender must be Male or Female.";
  return null;
};

/** Null when the rule is usable; otherwise what is wrong, in words. Whether a category exists is checked where the categories are known. */
export function validatePairingRule(rule: { label: string; attribute: string; value: string | null; minOthers: number; otherAttribute: string | null; otherValue: string | null }): string | null {
  const label = rule.label.trim();
  if (!label || label.length > MAX_PAIRING_LABEL) return `Give the rule a label of 1 to ${MAX_PAIRING_LABEL} characters, for example "No woman alone on nights".`;
  if (!Number.isInteger(rule.minOthers) || rule.minOthers < 1 || rule.minOthers > MAX_PAIRING_OTHERS) return `How many other people are needed must be a whole number from 1 to ${MAX_PAIRING_OTHERS}.`;
  const who = knownValue(rule.attribute, rule.value);
  if (who) return who;
  if (rule.otherAttribute === null && rule.otherValue === null) return null;
  if (rule.otherAttribute === null || rule.otherValue === null) return "Choose the kind of person needed, or leave it as anyone.";
  return knownValue(rule.otherAttribute, rule.otherValue);
}
