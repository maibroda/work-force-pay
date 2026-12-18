/**
 * Bulk onboarding, phase 2: CHECKING a read workbook (docs/plans/bulk-onboarding.md). Pure: it gets the parsed workbook and a snapshot of what the company already has, and
 * returns every problem found. It reads and writes nothing, so it can be tested without a database and run again on the same file at posting time.
 *
 * What it checks is what the workbook's own rules and row checks say (schema.ts, template.ts), so the server and the sheet agree, plus what the sheet cannot know: what is already
 * in the company, and what the other sheets say. It makes NO tax or pay rule: pay day and proration are compared with the company's settings, the split is only "adds up to 100",
 * and every statutory figure is left to the effective-dated settings at posting time. Messages name the sheet, row and column in plain words and never repeat a personal value
 * (a name, a NIN, an account number), so an error report can be shared.
 */
import { MoneyError, pctToRate, toKobo, type Kobo } from "../money-exact";
import { DEFAULT_BANKS, resolveBank } from "../bank-codes";
import { parseDate } from "../employee-import";
import type { ParsedRow, ParsedWorkbook } from "./reader";
import { LISTS, SEED_COMPONENTS, sheetDefs, type FieldDef, type ListKey, type SheetDef, type SheetKey } from "./schema";
import { grossFromAmounts, splitGross } from "./split";
import { wageFloorCheck, type WageFloorData } from "./wage-floor";

export type Severity = "ERROR" | "WARNING" | "INFO";

export interface Issue {
  sheet: SheetKey | "FILE";
  /** The workbook row; 0 for a problem with the whole sheet or file. */
  row: number;
  /** The field key and the heading, when the problem is in one column. */
  field?: string;
  column?: string;
  severity: Severity;
  /** A stable code so reports and tests do not depend on wording. */
  code: string;
  message: string;
}

/** What the company already has, loaded by the service. Plain data, so the checker needs no database. */
export interface ReferenceData {
  /** Today in Lagos, YYYY-MM-DD. */
  today: string;
  company: { payDay: number; prorationBasis: "Calendar days" | "30 days" };
  /** The company's job categories (grade names). */
  grades: readonly string[];
  /** The company's own lists, when it has them (blank means: not checked). */
  payrollGroups?: readonly string[];
  paymentBatches?: readonly string[];
  shiftPatterns?: readonly string[];
  pfas: readonly string[];
  existing: {
    /** client code -> true */
    clients: ReadonlySet<string>;
    /** contract number -> the client code it belongs to */
    contracts: ReadonlyMap<string, string>;
    /** site code -> the client code it belongs to */
    sites: ReadonlyMap<string, string>;
    /** staff numbers already in the company */
    employees: ReadonlySet<string>;
    /** "client code|grade (lower case)" that already have a salary structure */
    structures: ReadonlySet<string>;
    /** bank account number -> staff number that holds it */
    accounts: ReadonlyMap<string, string>;
    /** "name key|date of birth" (see personKey) -> staff number of the person the company already has. Optional: absent means the possible-duplicate check against the company is not run. */
    people?: ReadonlyMap<string, string>;
  };
  /**
   * The company's minimum wage rule and contract rates, for the wage-floor warning (docs/plans/minimum-wage-onboarding-warning.md). Absent means the check is not run at all, so every caller
   * that does not pass it is unchanged. `applies` is the company's own switch for the requirement.
   */
  wageFloor?: WageFloorData & { applies: boolean };
  /**
   * The company's contract rates, one row per client and grade and period, WITHOUT the amounts: only whether a rate exists is needed. Absent means the "no contract rate" check is not run, so every
   * caller that does not pass it is unchanged. It is separate from `wageFloor` on purpose: a company with no minimum wage rule still cannot pay a guard who has no rate.
   */
  contractRates?: readonly { clientCode: string; gradeName: string; effectiveFrom: string; effectiveTo: string | null }[];
}

/** What the wage-floor check covered, kept with the upload so a guard it could not compare never looks like a pass. */
export interface WageFloorSummary {
  /** ON: checked. OFF: the company has switched the requirement off. NO_RULE: the company holds no minimum wage rule. */
  state: "ON" | "OFF" | "NO_RULE";
  /** Guards compared with the floor (below it or not). */
  compared: number;
  /** Guards warned. */
  warned: number;
  /** Guards with no personal gross whose client and grade have no contract rate held yet. */
  noRate: number;
  /** Guards not checked because the rule names the pay components that count. */
  components: number;
  /** Guards for whom no rule is in force on the day judged. */
  noRule: number;
  /** Guards already in the company (the row only updates them). */
  existing: number;
  /** Guards who have left. */
  left: number;
}

export type Action = "CREATE" | "UPDATE";
export interface SheetCounts {
  rows: number;
  errors: number;
  warnings: number;
  create: number;
  update: number;
}
export interface ValidationResult {
  /** Up to MAX_ISSUES, errors first within each sheet's order of appearance. */
  issues: Issue[];
  /** Every issue found, even when the list above was cut. */
  totalErrors: number;
  totalWarnings: number;
  truncated: boolean;
  sheets: Record<SheetKey, SheetCounts>;
  /** How many guards are over their site's quota, and by how many in all. */
  overQuota: { sites: number; guards: number };
  /** The wage-floor check's coverage; null when the caller gave no minimum wage data. */
  wageFloor: WageFloorSummary | null;
}

export const MAX_ISSUES = 10_000;

// ───────────────────────────── single values ─────────────────────────────

/** A date typed as text, or an Excel date number that arrived without a date format. */
export function toIsoDate(text: string): string | null {
  const direct = parseDate(text);
  if (direct) return direct;
  if (/^\d{5}$/.test(text.trim())) {
    const n = Number(text);
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

const isInt = (t: string) => /^\d+$/.test(t);
const isDecimal = (t: string) => /^\d+(\.\d+)?$/.test(t);
const PHONE = /^(0\d{10}|\+234\d{10})$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** One person's name and date of birth as a comparison key: letters only, lower case, so spacing, case and punctuation do not hide a repeat. */
export const personKey = (firstName: string, surname: string, dob: string): string => `${(firstName + surname).toLowerCase().replace(/[^a-z]/g, "")}|${dob}`;

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Ages in whole years on a date (both YYYY-MM-DD). */
export function ageOn(dob: string, on: string): number {
  const [by, bm, bd] = dob.split("-").map(Number);
  const [y, m, d] = on.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

// ───────────────────────────── the checker ─────────────────────────────

const ZERO_COUNTS = (): SheetCounts => ({ rows: 0, errors: 0, warnings: 0, create: 0, update: 0 });
const KEY_SEP = "\u0001";

export function validateOnboarding(parsed: ParsedWorkbook, ref: ReferenceData): ValidationResult {
  const defs = new Map<SheetKey, SheetDef>(sheetDefs().map((d) => [d.key, d] as [SheetKey, SheetDef]));
  const issues: Issue[] = [];
  let dropped = 0;
  let overSites = 0;
  let overGuards = 0;
  const sheets = Object.fromEntries([...defs.keys()].map((k) => [k, ZERO_COUNTS()])) as Record<SheetKey, SheetCounts>;
  let totalErrors = 0;
  let totalWarnings = 0;
  const wf = ref.wageFloor;
  const wageFloor: WageFloorSummary | null = wf
    ? { state: !wf.applies ? "OFF" : wf.rules.length ? "ON" : "NO_RULE", compared: 0, warned: 0, noRate: 0, components: 0, noRule: 0, existing: 0, left: 0 }
    : null;

  const add = (sheet: SheetKey | "FILE", row: number, severity: Severity, code: string, message: string, field?: FieldDef) => {
    if (severity === "ERROR") totalErrors++;
    else if (severity === "WARNING") totalWarnings++;
    if (sheet !== "FILE") {
      if (severity === "ERROR") sheets[sheet].errors++;
      else if (severity === "WARNING") sheets[sheet].warnings++;
    }
    if (issues.length < MAX_ISSUES) issues.push({ sheet, row, field: field?.key, column: field?.label, severity, code, message });
    else if (severity !== "INFO") dropped++;
  };

  for (const reason of parsed.fatal) add("FILE", 0, "ERROR", "FILE_UNUSABLE", reason);
  if (parsed.fatal.length) return finish();

  for (const def of defs.values()) {
    const s = parsed.sheets[def.key];
    sheets[def.key].rows = s.rows.length;
    if (s.missingHeadings.length) add(def.key, 0, "ERROR", "HEADING_MISSING", `The ${def.key} sheet is missing the heading${s.missingHeadings.length > 1 ? "s" : ""} ${s.missingHeadings.map((h) => `"${h}"`).join(", ")}. Do not change or delete the heading row: download the current template.`);
  }
  if (Object.values(sheets).every((c) => c.rows === 0)) add("FILE", 0, "ERROR", "NOTHING_TO_IMPORT", "The workbook has no rows filled in.");

  const field = (sheet: SheetKey, key: string): FieldDef => defs.get(sheet)!.fields.find((f) => f.key === key)!;
  const val = (r: ParsedRow, k: string) => r.values[k] ?? "";

  // ── the company's lists ──
  const gradeSet = new Map(ref.grades.map((g) => [g.trim().toLowerCase(), g]));
  const listSet = (key: ListKey): Set<string> | null => {
    switch (key) {
      case "grades": return new Set(gradeSet.keys());
      case "payrollGroups": return ref.payrollGroups ? new Set(ref.payrollGroups.map((x) => x.toLowerCase())) : null;
      case "paymentBatches": return ref.paymentBatches ? new Set(ref.paymentBatches.map((x) => x.toLowerCase())) : null;
      case "shiftPatterns": return new Set((ref.shiftPatterns ?? LISTS.shiftPatterns.values).map((x) => x.toLowerCase()));
      default: return new Set(LISTS[key].values.map((x) => x.toLowerCase()));
    }
  };
  const listCache = new Map<ListKey, Set<string> | null>();
  const allowed = (k: ListKey) => {
    if (!listCache.has(k)) listCache.set(k, listSet(k));
    return listCache.get(k)!;
  };

  /** The message for a value that does not suit its column, or null. A blank value is the caller's business (required / conditional). */
  const badValue = (f: FieldDef, text: string): string | null => {
    if (text === "") return null;
    if (f.maxLength && f.type !== "digits" && f.type !== "nuban" && text.length > f.maxLength) return `${f.label} is longer than ${f.maxLength} characters.`;
    switch (f.type) {
      case "list": {
        if (!f.list) return null; // a column of codes: checked against the other sheets
        if (f.list === "banks") return LISTS.banks.values.some((b) => sameText(b, text)) || resolveBank(text, DEFAULT_BANKS) ? null : "The bank is not on the list, so no bank payment code can be found for it. Choose it from the drop-down.";
        const set = allowed(f.list);
        if (set === null) return null;
        if (f.list === "grades" && set.size === 0) return "The company has no job categories yet. Create the grades first (they must exist before guards can be put in them).";
        return set.has(text.toLowerCase()) ? null : f.list === "grades" ? `${f.label} "${text}" is not one of the company's job categories.` : `${f.label} must be chosen from the list (${LISTS[f.list].title}).`;
      }
      case "integer": return isInt(text) ? null : `${f.label} must be a whole number, 0 or more.`;
      case "decimal": return isDecimal(text) ? null : `${f.label} must be a number, 0 or more.`;
      case "money":
        try {
          return toKobo(text) >= 0 ? null : `${f.label} cannot be negative.`;
        } catch (e) {
          return e instanceof MoneyError ? `${f.label} must be an amount in naira with at most two decimal places.` : `${f.label} is not an amount.`;
        }
      case "percent":
        try {
          return Number(pctToRate(text)) <= 1_000_000 ? null : `${f.label} cannot be more than 100.`;
        } catch {
          return `${f.label} must be a percentage from 0 to 100 with at most four decimal places.`;
        }
      case "date": return toIsoDate(text) ? null : `${f.label} is not a real date. Use a date such as 31/12/2026.`;
      case "phone": return PHONE.test(text) ? null : `${f.label} must be 11 digits starting with 0, or +234 and 10 digits.${/^\d{10}$/.test(text) ? " A leading zero may have been lost: format the column as text." : ""}`;
      case "nuban": return /^\d{10}$/.test(text) ? null : `${f.label} must be exactly 10 digits.${/^\d{9}$/.test(text) ? " A leading zero may have been lost: format the column as text." : ""}`;
      case "digits": return new RegExp(`^\\d{${f.maxLength ?? 11}}$`).test(text) ? null : `${f.label} must be exactly ${f.maxLength ?? 11} digits.`;
      case "email": return EMAIL.test(text) ? null : `${f.label} is not an email address.`;
      case "month": return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? null : `${f.label} must be a year and month such as 2026-07.`;
      default: return null;
    }
  };

  /** The generic checks of every row of a sheet: required, a value that suits its column. Returns the keys that are wrong so a later rule does not pile on. */
  const generic = (sheet: SheetKey, r: ParsedRow): Set<string> => {
    const wrong = new Set<string>();
    for (const f of defs.get(sheet)!.fields) {
      const text = val(r, f.key);
      if (text === "") {
        if (f.need === "required") {
          add(sheet, r.row, "ERROR", "REQUIRED", `${f.label} is required.`, f);
          wrong.add(f.key);
        }
        continue;
      }
      const m = badValue(f, text);
      if (m) {
        add(sheet, r.row, "ERROR", "INVALID_VALUE", m, f);
        wrong.add(f.key);
      }
    }
    return wrong;
  };

  const dupIn = <T>(map: Map<string, T>, key: string, value: T): T | undefined => {
    const prior = map.get(key);
    if (prior === undefined) map.set(key, value);
    return prior;
  };

  // ───────────── PAY_COMPONENTS (fixed by the template version; the flags may change) ─────────────
  {
    const seen = new Map<string, number>();
    for (const r of parsed.sheets.PAY_COMPONENTS.rows) {
      generic("PAY_COMPONENTS", r);
      const code = val(r, "component_code").toUpperCase();
      const seed = SEED_COMPONENTS.find((c) => c.code === code);
      if (!seed) add("PAY_COMPONENTS", r.row, "ERROR", "COMPONENT_UNKNOWN", `"${val(r, "component_code")}" is not one of this template's components. The list is fixed by the template version: ask for a new template version to add a component.`, field("PAY_COMPONENTS", "component_code"));
      else {
        if (!sameText(val(r, "component_name"), seed.name)) add("PAY_COMPONENTS", r.row, "ERROR", "COMPONENT_RENAMED", `The name of ${seed.code} is fixed by the template version ("${seed.name}").`, field("PAY_COMPONENTS", "component_name"));
        if (val(r, "type") && !sameText(val(r, "type"), seed.type)) add("PAY_COMPONENTS", r.row, "ERROR", "COMPONENT_TYPE", `The type of ${seed.code} is fixed by the template version (${seed.type}).`, field("PAY_COMPONENTS", "type"));
      }
      const prior = dupIn(seen, code, r.row);
      if (prior !== undefined) add("PAY_COMPONENTS", r.row, "ERROR", "DUPLICATE", `${val(r, "component_code")} is also on row ${prior}.`, field("PAY_COMPONENTS", "component_code"));
    }
    const rows = parsed.sheets.PAY_COMPONENTS.rows.length;
    if (rows > 0) for (const c of SEED_COMPONENTS) if (!seen.has(c.code)) add("PAY_COMPONENTS", 0, "ERROR", "COMPONENT_MISSING", `The component ${c.code} is missing. Keep all the template's components: set what you do not use to 0% on the salary structure instead.`);
  }

  // ───────────── CLIENTS ─────────────
  const clientsInFile = new Map<string, number>(); // upper-case code -> row
  const contractsInFile = new Map<string, { row: number; client: string }>();
  for (const r of parsed.sheets.CLIENTS.rows) {
    const wrong = generic("CLIENTS", r);
    const code = val(r, "client_code");
    if (code && !/^[A-Za-z0-9-]+$/.test(code)) add("CLIENTS", r.row, "ERROR", "CODE_FORMAT", "Client code may contain only letters, digits and dashes.", field("CLIENTS", "client_code"));
    if (code) {
      const prior = dupIn(clientsInFile, code.toUpperCase(), r.row);
      if (prior !== undefined) add("CLIENTS", r.row, "ERROR", "DUPLICATE", `Client code ${code} is also on row ${prior}.`, field("CLIENTS", "client_code"));
      else if (ref.existing.clients.has(code)) sheets.CLIENTS.update++;
      else sheets.CLIENTS.create++;
    }
    const cref = val(r, "contract_ref");
    if (cref) {
      const prior = contractsInFile.get(cref.toUpperCase());
      if (prior) add("CLIENTS", r.row, "ERROR", "DUPLICATE", `Contract reference ${cref} is also on row ${prior.row}.`, field("CLIENTS", "contract_ref"));
      else contractsInFile.set(cref.toUpperCase(), { row: r.row, client: code });
      const owner = ref.existing.contracts.get(cref);
      if (owner !== undefined && code && owner !== code) add("CLIENTS", r.row, "ERROR", "CONTRACT_OWNED", `Contract reference ${cref} already belongs to another client in the company.`, field("CLIENTS", "contract_ref"));
    }
    const start = toIsoDate(val(r, "contract_start"));
    const end = toIsoDate(val(r, "contract_end"));
    if (start && end && end < start) add("CLIENTS", r.row, "ERROR", "DATE_ORDER", "Contract end is before the contract start.", field("CLIENTS", "contract_end"));
    if (!wrong.has("pay_day")) {
      const d = val(r, "pay_day");
      if (d && (Number(d) < 1 || Number(d) > 31)) add("CLIENTS", r.row, "ERROR", "INVALID_VALUE", "Pay day must be 1 to 31.", field("CLIENTS", "pay_day"));
      else if (d && Number(d) !== ref.company.payDay) add("CLIENTS", r.row, "ERROR", "PAYDAY_DIFFERS", `The company pays on day ${ref.company.payDay}. A different pay day for one client is not supported yet: enter ${ref.company.payDay}.`, field("CLIENTS", "pay_day"));
    }
    if (!wrong.has("proration_method") && val(r, "proration_method") && !sameText(val(r, "proration_method"), ref.company.prorationBasis)) add("CLIENTS", r.row, "ERROR", "PRORATION_DIFFERS", `The company prorates by "${ref.company.prorationBasis}". A different method for one client is not supported yet.`, field("CLIENTS", "proration_method"));
  }
  const clientKnown = (code: string) => clientsInFile.has(code.toUpperCase()) || ref.existing.clients.has(code);
  const clientRowCode = new Map<string, string>(); // upper-case -> as typed (first)
  for (const r of parsed.sheets.CLIENTS.rows) if (val(r, "client_code")) clientRowCode.set(val(r, "client_code").toUpperCase(), val(r, "client_code"));

  // ───────────── SITES_QUOTA ─────────────
  const siteClient = new Map<string, { client: string; row: number }>(); // upper site -> client
  const quotaKeys = new Map<string, { row: number; quota: number; grade: string }>();
  const siteFirstRow = new Map<string, ParsedRow>();
  const siteKey = (c: string, s: string, g: string, sh: string) => [c.toUpperCase(), s.toUpperCase(), g.toLowerCase(), sh.toLowerCase()].join(KEY_SEP);
  for (const r of parsed.sheets.SITES_QUOTA.rows) {
    const wrong = generic("SITES_QUOTA", r);
    const client = val(r, "client_code");
    const site = val(r, "site_code");
    const grade = val(r, "grade");
    if (client && !clientKnown(client)) add("SITES_QUOTA", r.row, "ERROR", "UNKNOWN_CLIENT", `Client code ${client} is not on the CLIENTS sheet or in the company.`, field("SITES_QUOTA", "client_code"));
    if (site) {
      const prior = siteClient.get(site.toUpperCase());
      if (!prior) {
        siteClient.set(site.toUpperCase(), { client, row: r.row });
        siteFirstRow.set(site.toUpperCase(), r);
        const owner = ref.existing.sites.get(site);
        if (owner !== undefined && client && owner !== client) add("SITES_QUOTA", r.row, "ERROR", "SITE_OWNED", `Site code ${site} already belongs to another client in the company.`, field("SITES_QUOTA", "site_code"));
        if (owner !== undefined) sheets.SITES_QUOTA.update++;
        else sheets.SITES_QUOTA.create++;
      } else {
        if (client && prior.client && prior.client.toUpperCase() !== client.toUpperCase()) add("SITES_QUOTA", r.row, "ERROR", "SITE_TWO_CLIENTS", `Site code ${site} is used for two clients (row ${prior.row} has ${prior.client}). A site belongs to one client.`, field("SITES_QUOTA", "site_code"));
        const first = siteFirstRow.get(site.toUpperCase())!;
        for (const k of ["site_name", "state"]) if (val(first, k) && val(r, k) && !sameText(val(first, k), val(r, k))) add("SITES_QUOTA", r.row, "WARNING", "SITE_DETAIL_DIFFERS", `${field("SITES_QUOTA", k).label} differs from row ${first.row} for the same site. The first row is used.`, field("SITES_QUOTA", k));
      }
    }
    if (client && site && grade && !wrong.has("grade")) {
      const key = siteKey(client, site, grade, val(r, "shift"));
      const quota = Number(val(r, "quota") || 0);
      const prior = quotaKeys.get(key);
      if (prior) add("SITES_QUOTA", r.row, "ERROR", "DUPLICATE", `This client, site, grade and shift is also on row ${prior.row}.`, field("SITES_QUOTA", "quota"));
      else quotaKeys.set(key, { row: r.row, quota, grade });
    }
  }
  const siteKnown = (site: string) => siteClient.has(site.toUpperCase()) || ref.existing.sites.has(site);
  const siteOwner = (site: string): string | undefined => siteClient.get(site.toUpperCase())?.client ?? ref.existing.sites.get(site);

  // ───────────── SALARY_STRUCTURE ─────────────
  interface StructRow { row: number; from: string; to: string | null; site: string; /** entered as component amounts (a fixed-amount structure) */ amounts: boolean }
  const structures = new Map<string, StructRow[]>(); // client|grade -> rows
  const earn = SEED_COMPONENTS.filter((c) => c.type === "Earning");
  for (const r of parsed.sheets.SALARY_STRUCTURE.rows) {
    const wrong = generic("SALARY_STRUCTURE", r);
    const client = val(r, "client_code");
    const grade = val(r, "grade");
    const site = val(r, "site_code");
    if (client && !clientKnown(client)) add("SALARY_STRUCTURE", r.row, "ERROR", "UNKNOWN_CLIENT", `Client code ${client} is not on the CLIENTS sheet or in the company.`, field("SALARY_STRUCTURE", "client_code"));
    if (site) {
      if (!siteKnown(site)) add("SALARY_STRUCTURE", r.row, "ERROR", "UNKNOWN_SITE", `Site code ${site} is not on the SITES_QUOTA sheet or in the company.`, field("SALARY_STRUCTURE", "site_code"));
      else if (client && siteOwner(site) && siteOwner(site)!.toUpperCase() !== client.toUpperCase()) add("SALARY_STRUCTURE", r.row, "ERROR", "SITE_OTHER_CLIENT", `Site ${site} does not belong to client ${client}.`, field("SALARY_STRUCTURE", "site_code"));
    }
    const from = toIsoDate(val(r, "effective_from"));
    const to = toIsoDate(val(r, "effective_to"));
    if (from && to && to < from) add("SALARY_STRUCTURE", r.row, "ERROR", "DATE_ORDER", "Effective to is before effective from.", field("SALARY_STRUCTURE", "effective_to"));
    // two entry modes
    const mode = val(r, "entry_mode");
    if (mode && !wrong.has("entry_mode")) {
      const amountsMode = sameText(mode, "Component amounts");
      const anyPct = earn.some((c) => val(r, `pct_${c.code}`) !== "");
      const anyAmt = earn.some((c) => val(r, `amt_${c.code}`) !== "");
      const badPct = earn.some((c) => wrong.has(`pct_${c.code}`));
      const badAmt = earn.some((c) => wrong.has(`amt_${c.code}`));
      if (amountsMode) {
        if (anyPct) add("SALARY_STRUCTURE", r.row, "WARNING", "IGNORED_PERCENTAGES", "Percentages are ignored in the Component amounts mode.", field("SALARY_STRUCTURE", "entry_mode"));
        if (!badAmt) {
          let gross: Kobo | null = null;
          try {
            gross = grossFromAmounts(earn.map((c) => toKobo(val(r, `amt_${c.code}`) || "0")));
          } catch {
            gross = null;
          }
          if (gross !== null && gross <= 0) add("SALARY_STRUCTURE", r.row, "ERROR", "NO_AMOUNTS", "Component amounts are all empty: the gross is their sum and must be more than 0.", field("SALARY_STRUCTURE", "entry_mode"));
          if (val(r, "gross_monthly") !== "" && gross !== null && !wrong.has("gross_monthly")) {
            try {
              if (toKobo(val(r, "gross_monthly")) !== gross) add("SALARY_STRUCTURE", r.row, "WARNING", "GROSS_IGNORED", "Gross monthly is ignored in the Component amounts mode: the gross is the sum of the amounts.", field("SALARY_STRUCTURE", "gross_monthly"));
            } catch { /* already reported */ }
          }
        }
      } else {
        if (anyAmt) add("SALARY_STRUCTURE", r.row, "WARNING", "IGNORED_AMOUNTS", "Component amounts are ignored in the Gross and % split mode.", field("SALARY_STRUCTURE", "entry_mode"));
        if (val(r, "gross_monthly") === "") add("SALARY_STRUCTURE", r.row, "ERROR", "REQUIRED", "Gross monthly is required in the Gross and % split mode.", field("SALARY_STRUCTURE", "gross_monthly"));
        else if (!wrong.has("gross_monthly") && toKobo(val(r, "gross_monthly")) <= 0) add("SALARY_STRUCTURE", r.row, "ERROR", "INVALID_VALUE", "Gross monthly must be more than 0.", field("SALARY_STRUCTURE", "gross_monthly"));
        if (!badPct) {
          if (!anyPct) add("SALARY_STRUCTURE", r.row, "ERROR", "NO_PERCENTAGES", "Fill the percentages: they must total 100.", field("SALARY_STRUCTURE", "entry_mode"));
          else {
            try {
              splitGross(toKobo(val(r, "gross_monthly") && !wrong.has("gross_monthly") ? val(r, "gross_monthly") : "0") as Kobo, earn.map((c) => ({ code: c.code, pct: val(r, `pct_${c.code}`) || "0" })));
            } catch (e) {
              add("SALARY_STRUCTURE", r.row, "ERROR", "PERCENT_TOTAL", e instanceof MoneyError ? `${e.message.replace(/\.$/, "")}. They are of the gross and must add up to exactly 100.` : "The percentages must total 100.", field("SALARY_STRUCTURE", "entry_mode"));
            }
          }
        }
      }
    }
    if (client && grade && from && !wrong.has("grade")) {
      const k = `${client.toUpperCase()}${KEY_SEP}${grade.toLowerCase()}`;
      const list = structures.get(k) ?? [];
      for (const o of list) {
        const sameScope = o.site.toUpperCase() === site.toUpperCase();
        const overlaps = sameScope && o.from <= (to ?? "9999-12-31") && from <= (o.to ?? "9999-12-31");
        if (overlaps) {
          add("SALARY_STRUCTURE", r.row, "ERROR", "OVERLAP", `This overlaps the structure on row ${o.row} for the same client, grade${site ? " and site" : ""}. A change is a new row starting the day after the old one ends.`, field("SALARY_STRUCTURE", "effective_from"));
          break;
        }
      }
      list.push({ row: r.row, from, to, site, amounts: !!mode && !wrong.has("entry_mode") && sameText(mode, "Component amounts") });
      structures.set(k, list);
    }
  }

  // ───────────── GUARDS ─────────────
  const staffInFile = new Map<string, number>();
  const nins = new Map<string, number>();
  const accounts = new Map<string, number>();
  const filled = new Map<string, number>();
  const guardKeysStaff = new Set<string>();
  const peopleInFile = new Map<string, number>(); // personKey -> first row
  for (const r of parsed.sheets.GUARDS.rows) {
    const wrong = generic("GUARDS", r);
    const staff = val(r, "staff_no");
    const client = val(r, "client_code");
    const site = val(r, "site_code");
    const grade = val(r, "grade");
    const shift = val(r, "shift");
    if (staff) {
      guardKeysStaff.add(staff.toUpperCase());
      const prior = dupIn(staffInFile, staff.toUpperCase(), r.row);
      if (prior !== undefined) add("GUARDS", r.row, "ERROR", "DUPLICATE", `Staff number ${staff} is also on row ${prior}.`, field("GUARDS", "staff_no"));
      else if (ref.existing.employees.has(staff)) {
        sheets.GUARDS.update++;
        add("GUARDS", r.row, "INFO", "EXISTING_EMPLOYEE", `Staff number ${staff} is already in the company: this row will update that person, not add a new one.`, field("GUARDS", "staff_no"));
      } else sheets.GUARDS.create++;
    }
    if (client && !clientKnown(client)) add("GUARDS", r.row, "ERROR", "UNKNOWN_CLIENT", `Client code ${client} is not on the CLIENTS sheet or in the company.`, field("GUARDS", "client_code"));
    if (site) {
      if (!siteKnown(site)) add("GUARDS", r.row, "ERROR", "UNKNOWN_SITE", `Site code ${site} is not on the SITES_QUOTA sheet or in the company.`, field("GUARDS", "site_code"));
      else if (client && siteOwner(site) && siteOwner(site)!.toUpperCase() !== client.toUpperCase()) add("GUARDS", r.row, "ERROR", "SITE_OTHER_CLIENT", `Site ${site} does not belong to client ${client}.`, field("GUARDS", "site_code"));
    }
    // the quota row this guard fills
    if (client && site && grade && !wrong.has("grade") && siteKnown(site) && clientKnown(client)) {
      const key = siteKey(client, site, grade, shift);
      if (quotaKeys.has(key)) filled.set(key, (filled.get(key) ?? 0) + 1);
      else if (siteClient.has(site.toUpperCase())) add("GUARDS", r.row, "ERROR", "NO_QUOTA_ROW", `The SITES_QUOTA sheet has no row for this site${shift ? ", grade and shift" : " and grade"}. Add the quota row first (a headcount of 0 is allowed).`, field("GUARDS", "grade"));
    }
    // dates
    const dob = toIsoDate(val(r, "dob"));
    const employed = toIsoDate(val(r, "employment_date"));
    const deployed = toIsoDate(val(r, "deployment_date"));
    const exited = toIsoDate(val(r, "exit_date"));
    if (employed && employed > ref.today) add("GUARDS", r.row, "ERROR", "FUTURE_DATE", "Employment date is in the future.", field("GUARDS", "employment_date"));
    if (employed && deployed && deployed < employed) add("GUARDS", r.row, "ERROR", "DATE_ORDER", "Deployment date is before the employment date.", field("GUARDS", "deployment_date"));
    if (deployed && exited && exited < deployed) add("GUARDS", r.row, "ERROR", "DATE_ORDER", "Exit date is before the deployment date.", field("GUARDS", "exit_date"));
    if (dob && (deployed ?? employed)) {
      const on = (deployed ?? employed) as string;
      const age = ageOn(dob, on);
      if (age < 18 || age > 65) add("GUARDS", r.row, "ERROR", "AGE_RANGE", `Age on the deployment date would be ${age}: it must be 18 to 65.`, field("GUARDS", "dob"));
    }
    const status = val(r, "status");
    if (status && !wrong.has("status")) {
      if (sameText(status, "Exited") && !val(r, "exit_date")) add("GUARDS", r.row, "WARNING", "EXIT_DATE_MISSING", "Status is Exited but there is no exit date.", field("GUARDS", "exit_date"));
      if (!sameText(status, "Exited") && val(r, "exit_date")) add("GUARDS", r.row, "WARNING", "EXIT_DATE_STATUS", "There is an exit date but the status is not Exited.", field("GUARDS", "status"));
    }
    // bank details go together
    const bank = ["bank_name", "account_no", "account_name"].map((k) => val(r, k));
    const bankFilled = bank.filter((x) => x !== "").length;
    if (bankFilled > 0 && bankFilled < 3) add("GUARDS", r.row, "ERROR", "BANK_INCOMPLETE", "Bank name, account number and account name go together: fill all three or none.", field("GUARDS", bank[0] === "" ? "bank_name" : bank[1] === "" ? "account_no" : "account_name"));
    if (bank[1] && !wrong.has("account_no")) {
      const prior = accounts.get(bank[1]);
      if (prior !== undefined) add("GUARDS", r.row, "WARNING", "DUPLICATE_ACCOUNT", `This bank account is also used on row ${prior}. Two people paid into one account needs a reason.`, field("GUARDS", "account_no"));
      else accounts.set(bank[1], r.row);
      const holder = ref.existing.accounts.get(bank[1]);
      if (holder !== undefined && holder !== staff) add("GUARDS", r.row, "WARNING", "ACCOUNT_IN_COMPANY", "This bank account is already held by a different employee in the company.", field("GUARDS", "account_no"));
    }
    // identity
    const nin = val(r, "nin");
    if (nin && !wrong.has("nin")) {
      const prior = nins.get(nin);
      if (prior !== undefined) add("GUARDS", r.row, "ERROR", "DUPLICATE_NIN", `This NIN is also on row ${prior}: a person cannot be two guards.`, field("GUARDS", "nin"));
      else nins.set(nin, r.row);
    }
    // pension
    if (val(r, "rsa_pin") && !val(r, "pfa")) add("GUARDS", r.row, "ERROR", "PFA_MISSING", "PFA name is required when an RSA PIN is filled.", field("GUARDS", "pfa"));
    if (val(r, "pfa") && ref.pfas.length && !ref.pfas.some((p) => sameText(p, val(r, "pfa")))) add("GUARDS", r.row, "WARNING", "PFA_UNKNOWN", "This PFA is not on the company's list of pension fund administrators. Add it under Settings before posting.", field("GUARDS", "pfa"));
    // the same name and date of birth as someone else: a warning only (an exact repeat of the staff number, NIN or account is already an error above)
    if (dob && val(r, "first_name") && val(r, "surname")) {
      const key = personKey(val(r, "first_name"), val(r, "surname"), dob);
      const priorRow = peopleInFile.get(key);
      if (priorRow !== undefined) add("GUARDS", r.row, "WARNING", "POSSIBLE_DUPLICATE_PERSON", `This person has the same name and date of birth as row ${priorRow} on this sheet. Check they are not the same person entered twice.`, field("GUARDS", "surname"));
      else peopleInFile.set(key, r.row);
      const holder = ref.existing.people?.get(key);
      if (holder !== undefined && holder !== staff) add("GUARDS", r.row, "WARNING", "POSSIBLE_DUPLICATE_PERSON", `This person has the same name and date of birth as the person with staff number ${holder} already in the company. Check they are not the same person.`, field("GUARDS", "surname"));
    }
    // the gross override
    if (val(r, "gross_override") && !wrong.has("gross_override")) {
      if (toKobo(val(r, "gross_override")) <= 0) add("GUARDS", r.row, "ERROR", "INVALID_VALUE", "Gross override must be more than 0.", field("GUARDS", "gross_override"));
      if (!val(r, "override_reason")) add("GUARDS", r.row, "ERROR", "REASON_MISSING", "Override reason is required when a gross override is filled.", field("GUARDS", "override_reason"));
      // a personal gross from the workbook always ends (founder, 2026-12-13, decision 8): no date, no override
      if (!val(r, "override_valid_to")) add("GUARDS", r.row, "ERROR", "OVERRIDE_EXPIRY_MISSING", "Override valid to is required when a gross override is filled: a personal gross from the workbook always ends on a date and is never permanent.", field("GUARDS", "override_valid_to"));
    }
    {
      const until = !wrong.has("override_valid_to") ? toIsoDate(val(r, "override_valid_to")) : null;
      if (until && val(r, "gross_override") && !wrong.has("gross_override")) {
        if (deployed && until < deployed) add("GUARDS", r.row, "ERROR", "OVERRIDE_EXPIRY_BEFORE_START", "Override valid to is before the deployment date, so the override would end before the guard is deployed.", field("GUARDS", "override_valid_to"));
        else if (until < ref.today) add("GUARDS", r.row, "WARNING", "OVERRIDE_EXPIRY_PASSED", "Override valid to has already passed, so this override would never apply.", field("GUARDS", "override_valid_to"));
      }
      if (until && !val(r, "gross_override")) add("GUARDS", r.row, "WARNING", "OVERRIDE_EXPIRY_UNUSED", "Override valid to is filled but there is no gross override, so the date is ignored.", field("GUARDS", "override_valid_to"));
    }
    // a fixed-amount structure and a personal gross cannot be combined (founder Q4): the gross is the sum of the amounts, so there is nothing for a personal gross to replace
    if (client && grade && deployed && !wrong.has("grade") && val(r, "gross_override") && !wrong.has("gross_override")) {
      const rows = structures.get(`${client.toUpperCase()}${KEY_SEP}${grade.toLowerCase()}`) ?? [];
      const fixed = rows.some((s2) => s2.amounts && s2.from <= deployed && deployed <= (s2.to ?? "9999-12-31") && (!s2.site || s2.site.toUpperCase() === site.toUpperCase()));
      if (fixed) add("GUARDS", r.row, "ERROR", "FIXED_AMOUNT_WITH_OVERRIDE", `The salary structure for client ${client} and grade ${grade} is entered as component amounts, so a personal gross cannot be combined with it. Clear the gross override, or enter the structure as a gross and percentage split.`, field("GUARDS", "gross_override"));
    }
    // where the pay comes from: a salary structure in force on the deployment date, or the company's existing one, or the override
    if (client && grade && deployed && !wrong.has("grade") && !val(r, "gross_override")) {
      const rows = structures.get(`${client.toUpperCase()}${KEY_SEP}${grade.toLowerCase()}`) ?? [];
      const inForce = rows.some((s) => s.from <= deployed && deployed <= (s.to ?? "9999-12-31") && (!s.site || s.site.toUpperCase() === site.toUpperCase()));
      const inCompany = ref.existing.structures.has(`${client}|${grade.toLowerCase()}`);
      if (!inForce && !inCompany) add("GUARDS", r.row, "ERROR", "NO_STRUCTURE", "There is no salary structure for this client and grade in force on the deployment date (and no gross override). Add a row to SALARY_STRUCTURE.", field("GUARDS", "grade"));
    }
    // a new guard with no personal gross is paid from the contract rate for the client and grade (rates.ts resolve): with none in force on the day judged, the pay run could not pay them. A WARNING here, not an
    // error: contract rates are entered by hand after the clients are posted, and posting needs a batch without errors, so an error could never clear. Posting the guards (3b-4) must refuse such a guard.
    if (ref.contractRates && client && grade && deployed && !wrong.has("grade") && !val(r, "gross_override") && clientKnown(client) && !(staff && ref.existing.employees.has(staff))) {
      const judged = deployed > ref.today ? deployed : ref.today;
      const left = sameText(status, "Exited") || (exited !== null && exited !== "" && exited < judged);
      const c = client.toUpperCase();
      const g = grade.trim().toLowerCase();
      const hasRate = ref.contractRates.some((x) => x.clientCode.toUpperCase() === c && x.gradeName.trim().toLowerCase() === g && x.effectiveFrom <= judged && (x.effectiveTo === null || x.effectiveTo >= judged));
      if (!left && !hasRate)
        add("GUARDS", r.row, "WARNING", "NO_CONTRACT_RATE", `There is no contract rate for client ${client} and grade ${grade} in force on ${judged}, and this row has no personal gross, so the pay run could not pay this guard. Guards cannot be posted without one: ask someone who can enter contract rates to add it (for a client that is new on this workbook, once the clients are posted), or give the guard a personal gross.`, field("GUARDS", "grade"));
    }
    // the wage-floor warning: full-month pay against the minimum wage floor of the SITE's state (a warning only; docs/plans/minimum-wage-onboarding-warning.md)
    if (wf && wageFloor?.state === "ON" && client && site && grade && deployed && !wrong.has("grade") && clientKnown(client) && siteKnown(site)) {
      let override: Kobo | null = null;
      if (val(r, "gross_override") && !wrong.has("gross_override")) {
        try {
          const k = toKobo(val(r, "gross_override"));
          if (k > 0) override = k;
        } catch {
          override = null; // not a clean amount: the row check above reports it
        }
      }
      const sheetSite = siteFirstRow.get(site.toUpperCase());
      const siteState = sheetSite ? val(sheetSite, "state") || null : wf.siteStates?.get(site.toUpperCase()) ?? null;
      const res = wageFloorCheck(
        { clientCode: client, siteCode: site, siteState, grade, status, deploymentDate: deployed, exitDate: exited ?? "", today: ref.today, existingPerson: !!staff && ref.existing.employees.has(staff), grossOverride: override },
        wf,
      );
      if (res.kind === "WARNING") {
        wageFloor.compared++;
        wageFloor.warned++;
        add("GUARDS", r.row, "WARNING", "BELOW_MINIMUM_WAGE", res.message);
      } else if (res.kind === "PASSED") wageFloor.compared++;
      else if (res.reason === "NO_RATE") wageFloor.noRate++;
      else if (res.reason === "COMPONENTS") wageFloor.components++;
      else if (res.reason === "NO_RULE") wageFloor.noRule++;
      else if (res.reason === "EXISTING_PERSON") wageFloor.existing++;
      else if (res.reason === "LEFT") wageFloor.left++;
    }
  }

  // quota balance: a warning on the quota row, never an error
  for (const [key, q] of quotaKeys) {
    const n = filled.get(key) ?? 0;
    if (n > q.quota) {
      overSites++;
      overGuards += n - q.quota;
      add("SITES_QUOTA", q.row, "WARNING", "OVER_QUOTA", `${n} guards are placed here but the contract pays for ${q.quota}. This is a warning: confirm it before posting.`, field("SITES_QUOTA", "quota"));
    }
  }

  // ───────────── OPENING_BALANCES and PERIOD_INPUTS (checked and kept; not posted until the engine can read them) ─────────────
  const staffKnown = (s: string) => guardKeysStaff.has(s.toUpperCase()) || ref.existing.employees.has(s);
  for (const sheet of ["OPENING_BALANCES", "PERIOD_INPUTS"] as const) {
    const seen = new Map<string, number>();
    const rows = parsed.sheets[sheet].rows;
    if (rows.length) add(sheet, 0, "INFO", "NOT_POSTED_YET", `${rows.length} row(s) are checked and kept with this upload, but ${sheet === "OPENING_BALANCES" ? "opening balances" : "period inputs"} are not posted to pay in this release.`);
    for (const r of rows) {
      generic(sheet, r);
      const staff = val(r, "staff_no");
      if (staff && !staffKnown(staff)) add(sheet, r.row, "ERROR", "UNKNOWN_STAFF", `Staff number ${staff} is not on the GUARDS sheet or in the company.`, field(sheet, "staff_no"));
      const key = sheet === "OPENING_BALANCES" ? staff.toUpperCase() : `${staff.toUpperCase()}${KEY_SEP}${val(r, "pay_period")}`;
      if (staff) {
        const prior = dupIn(seen, key, r.row);
        if (prior !== undefined) add(sheet, r.row, "ERROR", "DUPLICATE", `This ${sheet === "OPENING_BALANCES" ? "person" : "person and pay period"} is also on row ${prior}.`, field(sheet, "staff_no"));
      }
    }
  }

  return finish();

  function finish(): ValidationResult {
    return { issues, totalErrors, totalWarnings, truncated: dropped > 0, sheets, overQuota: { sites: overSites, guards: overGuards }, wageFloor };
  }
}
