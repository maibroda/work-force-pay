/**
 * The pure part of the guided first PAYE setup (docs/plans/first-paye-setup.md). No database and NO TAX FIGURE of its own: every band, rate, relief and ceiling is typed in by the
 * administrator from the tax adviser's schedule. This file only checks that what was typed hangs together, and works a sample month by the same exact function the payroll uses.
 */
import { computePayeKobo, type ReliefKind, type TaxRuleDef } from "./paye";
import { koboFromNaira, koboToNumber, type Kobo } from "../money-exact";
import { validateTiming } from "../paye-dates";

export type SetupBand = { lowerBound: number; upperBound: number | null; rate: number };
export type SetupRelief = { code: string; name: string; type: ReliefKind; rate?: number | null; amount?: number | null; cap?: number | null };
export type SetupExemption = { code: string; description: string; annualGrossCeiling: number };
export type PayeSetupInput = {
  code: string;
  name: string;
  version: string;
  legalBasis: string;
  effectiveFrom: string;
  bands: SetupBand[];
  reliefs: SetupRelief[];
  exemptions: SetupExemption[];
  payeDueDay: number | null;
  annualReturnMonth: number | null;
  annualReturnDay: number | null;
  latePenaltyPct: number | null;
};
export type SetupIssue = { field: string; message: string };

const money = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
const isKobo = (n: number) => Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const threeDecimals = (n: number) => Number.isFinite(n) && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6;
const realDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * What is wrong with a schedule typed in for a first PAYE rule. ERRORS stop it being saved; WARNINGS are shown but do not. `existing` is the company's own PAYE versions (code and
 * version only), so a version label is not used twice.
 */
export function validatePayeSetup(i: PayeSetupInput, existing: ReadonlyArray<{ code: string; version: string }> = []): { errors: SetupIssue[]; warnings: SetupIssue[] } {
  const errors: SetupIssue[] = [];
  const warnings: SetupIssue[] = [];
  const err = (field: string, message: string) => errors.push({ field, message });
  const warn = (field: string, message: string) => warnings.push({ field, message });

  if (i.code.trim().length < 2) err("code", "Give the rule a code (at least 2 characters).");
  if (i.name.trim().length < 3) err("name", "Give the rule a name (at least 3 characters).");
  if (!i.version.trim()) err("version", "Give this version a label, for example the year.");
  if (i.legalBasis.trim().length < 5) err("legalBasis", "Give the law, section, gazette or circular this schedule comes from.");
  if (!realDate(i.effectiveFrom)) err("effectiveFrom", "The effective date is not a real calendar day.");
  if (i.code.trim() && i.version.trim() && existing.some((e) => e.code === i.code.trim() && e.version === i.version.trim())) err("version", `Version ${i.version.trim()} of ${i.code.trim()} already exists. Use a new version label.`);

  // bands
  const b = i.bands;
  if (!b.length) err("bands", "Add at least one band.");
  b.forEach((x, n) => {
    const at = `Band ${n + 1}`;
    if (!Number.isFinite(x.lowerBound) || x.lowerBound < 0) err(`bands.${n}`, `${at}: the lower limit must be 0 or more.`);
    else if (!isKobo(x.lowerBound) || (x.upperBound !== null && !isKobo(x.upperBound))) err(`bands.${n}`, `${at}: amounts are in naira and kobo, with at most two decimal places.`);
    if (x.upperBound !== null && !(x.upperBound > x.lowerBound)) err(`bands.${n}`, `${at}: the upper limit must be above its lower limit.`);
    if (!Number.isFinite(x.rate) || x.rate < 0 || x.rate > 100) err(`bands.${n}`, `${at}: the rate must be between 0 and 100.`);
    else if (!threeDecimals(x.rate)) err(`bands.${n}`, `${at}: the rate can have at most three decimal places.`);
  });
  if (b.length) {
    if (b[0].lowerBound !== 0) err("bands.0", "The first band must start at 0.");
    b.forEach((x, n) => {
      const last = n === b.length - 1;
      if (!last) {
        const next = b[n + 1];
        if (x.upperBound === null) err(`bands.${n}`, `Only the top band can have no upper limit: band ${n + 1} has none but is not the last.`);
        else if (next.lowerBound > x.upperBound) err(`bands.${n}`, `There is a gap between band ${n + 1} and band ${n + 2}: band ${n + 1} ends at ${money(x.upperBound)} and band ${n + 2} starts at ${money(next.lowerBound)}.`);
        else if (next.lowerBound < x.upperBound) err(`bands.${n}`, `The bands overlap: band ${n + 1} ends at ${money(x.upperBound)} but band ${n + 2} starts at ${money(next.lowerBound)}.`);
        if (Number.isFinite(next.rate) && Number.isFinite(x.rate) && next.rate < x.rate) warn(`bands.${n + 1}`, `Band ${n + 2}'s rate (${next.rate}%) is lower than the band before (${x.rate}%): PAYE is normally progressive. Check this is intended.`);
      } else if (x.upperBound !== null) err(`bands.${n}`, `The top band must have no upper limit (band ${n + 1} stops at ${money(x.upperBound)}).`);
    });
  }

  // reliefs
  const seenR = new Set<string>();
  i.reliefs.forEach((r, n) => {
    const at = `Relief ${r.code || n + 1}`;
    const f = `reliefs.${n}`;
    const code = r.code.trim().toLowerCase();
    if (r.code.trim().length < 2) err(f, `${at}: give it a code (at least 2 characters).`);
    else if (seenR.has(code)) err(f, `The relief code ${r.code.trim()} is used twice.`);
    seenR.add(code);
    if (r.name.trim().length < 2) err(f, `${at}: give it a name.`);
    const rate = r.rate ?? null;
    const amount = r.amount ?? null;
    if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) err(f, `${at}: the rate must be between 0 and 100.`);
    if (amount !== null && (!isKobo(amount) || amount < 0)) err(f, `${at}: the amount must be 0 or more, in naira and kobo.`);
    if (r.cap !== null && r.cap !== undefined && (!isKobo(r.cap) || r.cap < 0)) err(f, `${at}: the cap cannot be below 0 and is in naira and kobo.`);
    switch (r.type) {
      case "PERCENT_OF_GROSS":
        if (rate === null) err(f, `${at}: this kind needs a rate (a percentage from 0 to 100).`);
        break;
      case "FIXED_ANNUAL":
        if (amount === null) err(f, `${at}: this kind needs an amount a year.`);
        break;
      case "PERCENT_OF_RENT_CAPPED":
        if (rate === null) err(f, `${at}: this kind needs a rate (a percentage of the rent).`);
        if (r.cap === null || r.cap === undefined) warn(f, `${at}: a percent-of-rent relief with no cap is not capped. Check this is intended.`);
        break;
      case "NHF":
        if (rate === null) warn(f, `${at}: an NHF relief has no rate, so it is worked only from the NHF amount actually deducted.`);
        break;
      case "EMPLOYEE_PENSION":
      case "NHIS":
        if (rate !== null || amount !== null) warn(f, `${at}: for this kind the figure comes from the payroll, so the rate or amount typed here is ignored.`);
        break;
    }
  });

  // exemptions
  const seenE = new Set<string>();
  i.exemptions.forEach((x, n) => {
    const f = `exemptions.${n}`;
    const code = x.code.trim().toLowerCase();
    if (x.code.trim().length < 2) err(f, `Exemption ${n + 1}: give it a code (at least 2 characters).`);
    else if (seenE.has(code)) err(f, `The exemption code ${x.code.trim()} is used twice.`);
    seenE.add(code);
    if (x.description.trim().length < 3) err(f, `Exemption ${x.code || n + 1}: describe it (at least 3 characters).`);
    if (!Number.isFinite(x.annualGrossCeiling) || x.annualGrossCeiling < 0 || !isKobo(x.annualGrossCeiling)) err(f, `Exemption ${x.code || n + 1}: the annual gross ceiling must be 0 or more, in naira and kobo.`);
  });

  // filing dates and the late penalty: all blank is allowed, as it is today
  const timing = { dueDay: i.payeDueDay, annualReturnMonth: i.annualReturnMonth, annualReturnDay: i.annualReturnDay, latePenaltyPct: i.latePenaltyPct };
  for (const m of validateTiming(timing)) err("filing", m);
  if (i.payeDueDay === null && i.annualReturnMonth === null && i.annualReturnDay === null && i.latePenaltyPct === null)
    warn("filing", "The PAYE filing dates and late penalty are not set: nothing will be worked out for filing until they are.");

  return { errors, warnings };
}

export type PreviewSample = { regularTaxable: number; irregularTaxable: number; employeePension: number; basic: number; annualRent?: number | null };
export type PreviewResult = {
  exempt: boolean;
  exemptionCode?: string;
  annualGross: number;
  reliefs: Array<{ code: string; name: string; amount: number }>;
  annualReliefs: number;
  annualChargeable: number;
  /** How much of the chargeable income falls in each band (an exact whole-kobo split; the tax itself is worked once, exactly, on the whole). */
  bandRows: Array<{ from: number; to: number | null; rate: number; inBand: number }>;
  annualTax: number;
  monthlyPaye: number;
  ruleVersion: string;
};

const sampleKobo = (n: number | null | undefined, what: string): Kobo => {
  const v = n ?? 0;
  if (!Number.isFinite(v) || v < 0) throw new Error(`${what} must be 0 or more.`);
  return koboFromNaira(v, what);
};

/** Works one sample month: the payroll's own exact PAYE function, plus how the chargeable income falls across the bands. Nothing is stored. The sample figures are the administrator's, and invented. */
export function previewPaye(rule: Pick<PayeSetupInput, "code" | "version" | "bands" | "reliefs" | "exemptions">, s: PreviewSample): PreviewResult {
  const def: TaxRuleDef = {
    code: rule.code,
    version: rule.version,
    bands: rule.bands,
    reliefs: rule.reliefs.map((r) => ({ ...r, active: true })),
    exemptions: rule.exemptions.map((x) => ({ ...x, active: true })),
  };
  const res = computePayeKobo(
    {
      regularTaxable: sampleKobo(s.regularTaxable, "The regular taxable pay"),
      irregularTaxable: sampleKobo(s.irregularTaxable, "The one-off taxable pay"),
      employeePension: sampleKobo(s.employeePension, "The employee pension"),
      basic: sampleKobo(s.basic, "The basic pay"),
      annualRent: s.annualRent === null || s.annualRent === undefined ? null : sampleKobo(s.annualRent, "The annual rent"),
    },
    def,
  );
  const chargeable = res.annualChargeable as number;
  const bandRows = rule.bands.map((b) => {
    const from = koboFromNaira(b.lowerBound) as number;
    const to = b.upperBound === null ? null : (koboFromNaira(b.upperBound) as number);
    const top = to === null ? chargeable : Math.min(chargeable, to);
    return { from: b.lowerBound, to: b.upperBound, rate: b.rate, inBand: res.exempt ? 0 : Math.max(0, top - from) / 100 };
  });
  return {
    exempt: res.exempt,
    exemptionCode: res.exemptionCode,
    annualGross: koboToNumber(res.annualGross),
    reliefs: res.reliefBreakdown.map((r) => ({ code: r.code, name: r.name, amount: koboToNumber(r.amount) })),
    annualReliefs: koboToNumber(res.annualReliefs),
    annualChargeable: koboToNumber(res.annualChargeable),
    bandRows,
    annualTax: koboToNumber(res.annualTax),
    monthlyPaye: koboToNumber(res.paye),
    ruleVersion: res.ruleVersion,
  };
}

// ─────────────────────── Reading the lines an administrator types ───────────────────────

const RELIEF_KINDS: readonly ReliefKind[] = ["PERCENT_OF_GROSS", "FIXED_ANNUAL", "PERCENT_OF_RENT_CAPPED", "EMPLOYEE_PENSION", "NHF", "NHIS"];
export const RELIEF_KIND_LIST = RELIEF_KINDS;
const NUM = /^-?\d+(\.\d+)?$/;
const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const optNum = (s: string | undefined): number | null | typeof NaN => (s === undefined || s.trim() === "" ? null : NUM.test(s.trim()) ? Number(s.trim()) : NaN);

export type Parsed<T> = { value: T[]; problems: SetupIssue[] };

/** One band per line: lower, upper, rate. Leave the upper limit blank for the top band. */
export function parseBandLines(text: string): Parsed<SetupBand> {
  const value: SetupBand[] = [];
  const problems: SetupIssue[] = [];
  lines(text).forEach((l, n) => {
    const p = l.split(",").map((x) => x.trim());
    const lower = optNum(p[0]);
    const upper = p.length >= 2 ? optNum(p[1]) : NaN;
    const rate = optNum(p[2]);
    if (p.length !== 3 || lower === null || Number.isNaN(lower) || Number.isNaN(upper) || rate === null || Number.isNaN(rate)) {
      problems.push({ field: "bands", message: `Bands, line ${n + 1}: write the lower limit, the upper limit and the rate, separated by commas (leave the upper limit blank for the top band).` });
      return;
    }
    value.push({ lowerBound: lower, upperBound: upper, rate });
  });
  return { value, problems };
}

/** One relief per line: code, name, kind, rate, amount, cap. The rate, amount and cap may be blank. */
export function parseReliefLines(text: string): Parsed<SetupRelief> {
  const value: SetupRelief[] = [];
  const problems: SetupIssue[] = [];
  lines(text).forEach((l, n) => {
    const p = l.split(",").map((x) => x.trim());
    const type = (p[2] ?? "").toUpperCase() as ReliefKind;
    const [rate, amount, cap] = [optNum(p[3]), optNum(p[4]), optNum(p[5])];
    if (p.length < 3 || p.length > 6 || !RELIEF_KINDS.includes(type) || [rate, amount, cap].some((x) => Number.isNaN(x))) {
      problems.push({ field: "reliefs", message: `Reliefs, line ${n + 1}: write code, name, kind, rate, amount, cap, separated by commas. The kind is one of ${RELIEF_KINDS.join(", ")}; the rate, amount and cap may be blank.` });
      return;
    }
    value.push({ code: p[0], name: p[1], type, rate, amount, cap });
  });
  return { value, problems };
}

/** One exemption per line: code, description, annual gross ceiling. The description may contain commas. */
export function parseExemptionLines(text: string): Parsed<SetupExemption> {
  const value: SetupExemption[] = [];
  const problems: SetupIssue[] = [];
  lines(text).forEach((l, n) => {
    const p = l.split(",").map((x) => x.trim());
    const ceiling = optNum(p[p.length - 1]);
    if (p.length < 3 || ceiling === null || Number.isNaN(ceiling)) {
      problems.push({ field: "exemptions", message: `Exemptions, line ${n + 1}: write code, description, annual gross ceiling, separated by commas.` });
      return;
    }
    value.push({ code: p[0], description: p.slice(1, -1).join(", "), annualGrossCeiling: ceiling });
  });
  return { value, problems };
}
