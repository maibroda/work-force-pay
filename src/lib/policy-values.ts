/**
 * Legal governance, PIECE G3 (docs/plans/legal-governance-g3-explain-back.md; the founder's choices of 2026-12-03): the approved values of a policy, and how they are compared with what a company has configured. Pure: no database, no framework.
 *
 * Some policies ARE settings (P1 paid sick days, P2 leave pay, P3 averaging, P4 the waiting period, P6 the cap on deductions); P5 (tax and pension treatment) and P7 (sickness data) are behaviour of the software with no setting to compare. A review that approves a
 * policy records the VALUES it approved (the recorder confirms them from the adviser's written advice: the software never decides what was approved). The gate then needs what is configured to be those values: a setting changed afterwards re-opens the review.
 * Nothing here says that a value is legally right: it only says whether the configured value is the one a review recorded.
 */
import { roundPlaces } from "./money-exact";
import type { PolicyRef } from "./policy-register";

export type ValueKind = "int" | "percent" | "bool" | "enum";
export type Scalar = number | boolean | string;

export interface ValueField {
  key: string;
  label: string;
  kind: ValueKind;
  min?: number;
  max?: number;
  options?: Array<{ value: string; label: string }>;
}

const LEAVE_BASIS = [
  { value: "BASIC", label: "the Basic part of the pay" },
  { value: "ALL_PAY", label: "all pay for hours worked" },
];
const AVERAGE_BASIS = [
  { value: "GROSS_EARNINGS", label: "average daily gross earnings" },
  { value: "HOURS_AT_WEEKDAY_RATE", label: "average hours x the weekday rate" },
];

/** The settings each policy's review approves. The keys are the names of the settings in the company's payroll rule and leave policy. */
export const POLICY_VALUE_FIELDS: Record<PolicyRef, ValueField[]> = {
  P1: [{ key: "sickDaysPerYear", label: "Paid sick days a year", kind: "int", min: 0, max: 366 }],
  P2: [
    { key: "hourlyLeavePct", label: "Leave pay percentage", kind: "percent" },
    { key: "hourlyLeaveBasis", label: "Leave pay basis", kind: "enum", options: LEAVE_BASIS },
  ],
  P3: [
    { key: "hourlyAverageBasis", label: "Averaging method", kind: "enum", options: AVERAGE_BASIS },
    { key: "hourlyAverageMonths", label: "Months averaged", kind: "int", min: 1, max: 24 },
    { key: "hourlyAverageWeekday", label: "Weekday hours count", kind: "bool" },
    { key: "hourlyAverageWeekend", label: "Weekend hours count", kind: "bool" },
    { key: "hourlyAverageHoliday", label: "Public holiday hours count", kind: "bool" },
  ],
  P4: [{ key: "eligibilityMonths", label: "Months of service before the entitlements", kind: "int", min: 0, max: 120 }],
  P5: [],
  P6: [{ key: "maxDeductionPctOfGross", label: "Cap on deductions (% of earnings)", kind: "percent" }],
  P7: [],
};

export type ApprovedValues = Record<string, Scalar>;

const isTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

function parseField(f: ValueField, raw: unknown): { ok: true; value: Scalar } | { ok: false; problem: string } {
  const bad = (why: string) => ({ ok: false as const, problem: `${f.label}: ${why}` });
  switch (f.kind) {
    case "int": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return bad("enter a whole number.");
      if (!Number.isInteger(n)) return bad("enter a whole number.");
      if (n < (f.min ?? 0) || n > (f.max ?? Number.MAX_SAFE_INTEGER)) return bad(`enter a number from ${f.min ?? 0} to ${f.max}.`);
      return { ok: true, value: n };
    }
    case "percent": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return bad("enter a percentage between 0 and 100.");
      if (n < 0 || n > 100) return bad("enter a percentage between 0 and 100.");
      if (!isTwoDecimals(n)) return bad("use at most two decimal places.");
      return { ok: true, value: roundPlaces(n, 2) };
    }
    case "bool": {
      if (raw === true || raw === "true" || raw === "on" || raw === "yes") return { ok: true, value: true };
      if (raw === false || raw === "false" || raw === "off" || raw === "no") return { ok: true, value: false };
      return bad("choose yes or no.");
    }
    case "enum": {
      const v = typeof raw === "string" ? raw : "";
      if (!f.options?.some((o) => o.value === v)) return bad(`choose one of: ${f.options?.map((o) => o.label).join("; ")}.`);
      return { ok: true, value: v };
    }
  }
}

/**
 * The values a review approved, checked and normalised: every setting of the policy for an approving outcome (approved as built, approved with amendments), none for a conflict (nothing was approved) and none for a policy that has no setting. Returns the problems in
 * plain language when the record is not right.
 */
export function validateApprovedValues(ref: PolicyRef, outcome: string, raw: Record<string, unknown> | null | undefined): { values: ApprovedValues | null; problems: string[] } {
  const fields = POLICY_VALUE_FIELDS[ref];
  const given = raw ?? {};
  const keys = Object.keys(given);
  const approving = outcome === "APPROVED_AS_BUILT" || outcome === "APPROVED_WITH_AMENDMENTS";
  if (!approving) return keys.length ? { values: null, problems: ["Approved values are recorded only with an approving outcome: with a conflict nothing was approved."] } : { values: null, problems: [] };
  if (!fields.length) return keys.length ? { values: null, problems: [`${ref} has no setting to approve, so no values are recorded with it.`] } : { values: null, problems: [] };
  const problems: string[] = [];
  const values: ApprovedValues = {};
  for (const k of keys) if (!fields.some((f) => f.key === k)) problems.push(`"${k}" is not a setting of ${ref}.`);
  for (const f of fields) {
    const raw1 = given[f.key];
    if (raw1 === undefined || raw1 === null || raw1 === "") {
      problems.push(`Enter the approved value for ${f.label}.`);
      continue;
    }
    const r = parseField(f, raw1);
    if (r.ok) values[f.key] = r.value;
    else problems.push(r.problem);
  }
  return problems.length ? { values: null, problems } : { values, problems: [] };
}

/** A value in words for the screen and the refusal. */
export function formatValue(f: ValueField, v: Scalar | null | undefined): string {
  if (v === null || v === undefined) return "not set";
  switch (f.kind) {
    case "percent":
      return `${Number(v)}%`;
    case "bool":
      return v ? "yes" : "no";
    case "enum":
      return f.options?.find((o) => o.value === v)?.label ?? String(v);
    default:
      return String(v);
  }
}

/** What is configured for each setting, with where each value is set (a payroll rule version, the leave policy, a contract rate). One entry per place, because a setting can differ between versions and contracts. */
export type ActualSources = Record<string, Array<{ where: string; value: Scalar | null }>>;

export interface ValueDifference {
  key: string;
  label: string;
  where: string;
  approved: string;
  actual: string;
}

/**
 * NO_SETTINGS: the policy has no setting to compare. MISSING: the review recorded no (or not all) values, so what was approved cannot be compared. MATCH: every configured value is the approved one. DIFFERENT: at least one is not.
 */
export type ValuesState = "NO_SETTINGS" | "MISSING" | "MATCH" | "DIFFERENT";
export interface ValuesCheck {
  state: ValuesState;
  differences: ValueDifference[];
}

const same = (a: Scalar | null, b: Scalar) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 0.005 : a === b);

/** Compares the values a review approved with every place the company has them configured. A setting with nothing configured at all counts as different ("not set"). */
export function checkValues(ref: PolicyRef, approved: ApprovedValues | null | undefined, actual: ActualSources): ValuesCheck {
  const fields = POLICY_VALUE_FIELDS[ref];
  if (!fields.length) return { state: "NO_SETTINGS", differences: [] };
  if (!approved || fields.some((f) => approved[f.key] === undefined)) return { state: "MISSING", differences: [] };
  const differences: ValueDifference[] = [];
  for (const f of fields) {
    const want = approved[f.key];
    const places = actual[f.key] ?? [];
    if (!places.length) {
      differences.push({ key: f.key, label: f.label, where: "nothing is configured for it", approved: formatValue(f, want), actual: "not set" });
      continue;
    }
    for (const p of places) if (p.value === null || !same(p.value, want)) differences.push({ key: f.key, label: f.label, where: p.where, approved: formatValue(f, want), actual: formatValue(f, p.value) });
  }
  return { state: differences.length ? "DIFFERENT" : "MATCH", differences };
}

/** The sentence that says what differs: up to three, then a count of the rest. */
export function differencesText(diffs: readonly ValueDifference[]): string {
  const shown = diffs.slice(0, 3).map((x) => `${x.label} is ${x.actual} in ${x.where} (approved: ${x.approved}).`);
  const rest = diffs.length - shown.length;
  return rest > 0 ? `${shown.join(" ")} (and ${rest} more)` : shown.join(" ");
}
