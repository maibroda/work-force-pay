/**
 * The Nigeria 2026 starter pack (docs/plans/nigeria-2026-draft-pack.md). DATA, never logic: every figure is labelled with where it came from and how sure that source is, and the whole pack is
 * loaded as DRAFT and UNVERIFIED. Nothing here is read by any payroll lookup. Activating a draft means someone checks each figure against the official source and records who, when and what
 * they checked it against (src/server/services/statutory-pack.ts).
 *
 * Two rules the founder set (2026-12-15): the 30-day basis, the 1.5 times overtime and the one-third cap on recoverable deductions are PROPOSALS a company confirms, never a built-in or
 * universal policy; and nothing is inherited from the old guarding defaults, so every employer-cost loading the pack does not support is an explicit 0.
 */
import { NHF_STANDARD_RATE_PCT } from "../standard-rates";

export const PACK_CODE = "NG-2026";
export const PACK_NAME = "Nigeria 2026 starter pack";
/** The date by which every figure should be checked again (the founder's table). */
export const REVERIFY_BY = "2027-03-04";

export type PackKind = "TAX" | "PENSION" | "PAYROLL" | "EMPLOYER_COST";
export const PACK_KINDS: readonly PackKind[] = ["TAX", "PENSION", "PAYROLL", "EMPLOYER_COST"];
export const PACK_KIND_NAMES: Record<PackKind, string> = { TAX: "PAYE (income tax)", PENSION: "Pension", PAYROLL: "Payroll rule", EMPLOYER_COST: "Employer contributions" };

/** OFFICIAL: from the body itself. PROFESSIONAL_SUMMARY: from an adviser's summary, to be checked against the Act. SECONDARY: a secondary source. PROPOSAL: the pack's suggestion, not a statutory figure. */
export type FigureSource = "OFFICIAL" | "PROFESSIONAL_SUMMARY" | "SECONDARY" | "PROPOSAL";
export const SOURCE_LABELS: Record<FigureSource, string> = {
  OFFICIAL: "Official source",
  PROFESSIONAL_SUMMARY: "Professional summary: check against the Act",
  SECONDARY: "Secondary source: confirm",
  PROPOSAL: "Proposal: your company confirms it",
};

export type PackFigure = { label: string; value: string; source: FigureSource; note?: string };
/** A value the pack does NOT supply: the person activating the draft types it. */
export type NeedsEntry = { field: string; label: string; hint: string };

export type PackDraftDef = {
  kind: PackKind;
  title: string;
  effectiveFrom: string;
  figures: PackFigure[];
  /** Questions the pack leaves open on purpose: no value is forced. */
  toConfirm: string[];
  needsEntry: NeedsEntry[];
  /** What the existing creator for this kind is given, apart from the fields in needsEntry. */
  input: Record<string, unknown>;
};

/** The PAYE bands of the pack, written out here as the pack's own data (a professional summary, not verified). A test fails if they ever differ from the golden dataset (tests/golden/golden_tax_bands.csv). */
const PACK_BANDS: Array<{ lowerBound: number; upperBound: number | null; rate: number }> = [
  { lowerBound: 0, upperBound: 800_000, rate: 0 },
  { lowerBound: 800_000, upperBound: 3_000_000, rate: 15 },
  { lowerBound: 3_000_000, upperBound: 12_000_000, rate: 18 },
  { lowerBound: 12_000_000, upperBound: 25_000_000, rate: 21 },
  { lowerBound: 25_000_000, upperBound: 50_000_000, rate: 23 },
  { lowerBound: 50_000_000, upperBound: null, rate: 25 },
];

const naira = (n: number) => `₦${n.toLocaleString("en-GB")}`;
const FROM = "2026-01-01";

export function nigeria2026Pack(): PackDraftDef[] {
  return [
    {
      kind: "TAX",
      title: "PAYE under the Nigeria Tax Act 2025",
      effectiveFrom: FROM,
      figures: [
        ...PACK_BANDS.map((b, i): PackFigure => ({
          label: `Band ${i + 1}`,
          value: `${b.upperBound === null ? `above ${naira(b.lowerBound)}` : `${naira(b.lowerBound)} to ${naira(b.upperBound)}`}: ${b.rate}%`,
          source: "PROFESSIONAL_SUMMARY",
        })),
        { label: "Rent relief", value: "20% of annual rent, at most ₦500,000", source: "PROFESSIONAL_SUMMARY" },
        { label: "Employee pension relief", value: "the employee's pension contribution", source: "PROFESSIONAL_SUMMARY" },
        { label: "Minimum wage exemption", value: `monthly pay of ₦70,000 or less (annual ceiling ${naira(840_000)})`, source: "PROFESSIONAL_SUMMARY" },
      ],
      toConfirm: [
        "PAYE remittance date: the 10th or the 21st of the next month (sources differ). Left blank.",
        "NHF relief (2.5% of basic, only for staff who opt in) is not in the draft: the rule creator cannot save a relief switched off, so add it in the ordinary way after activation.",
      ],
      needsEntry: [],
      input: {
        code: "NG-PAYE-NTA2025",
        name: "Nigeria PAYE: Nigeria Tax Act 2025 (starter pack)",
        version: "2026.1-STARTER",
        legalBasis: "Nigeria Tax Act 2025, personal income tax schedule effective 1 January 2026. Starter-pack figures from a professional summary: verify against the Act before use.",
        effectiveFrom: FROM,
        bands: PACK_BANDS.map((b) => ({ lowerBound: b.lowerBound, upperBound: b.upperBound, rate: b.rate })),
        reliefs: [
          { code: "PENSION", name: "Employee pension contribution", type: "EMPLOYEE_PENSION" },
          { code: "RENT", name: "Rent relief (20% of annual rent, max ₦500,000)", type: "PERCENT_OF_RENT_CAPPED", rate: 20, cap: 500_000 },
        ],
        exemptions: [{ code: "MIN_WAGE", description: "Earners of the national minimum wage (₦70,000/month) or less are exempt", annualGrossCeiling: 840_000 }],
      },
    },
    {
      kind: "PENSION",
      title: "Pension (Pension Reform Act 2014)",
      effectiveFrom: FROM,
      figures: [
        { label: "Employee rate", value: "8% of basic, housing and transport", source: "PROFESSIONAL_SUMMARY" },
        { label: "Employer rate", value: "10% of basic, housing and transport", source: "PROFESSIONAL_SUMMARY" },
      ],
      toConfirm: ["The employer contribution floor: 18% or 20% of the pensionable pay (sources differ). The draft uses 10% as the employer rate and forces nothing else."],
      needsEntry: [],
      input: { version: "2026.1-STARTER", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC", "HOUSING", "TRANSPORT"], effectiveFrom: FROM },
    },
    {
      kind: "EMPLOYER_COST",
      title: "Employer contributions",
      effectiveFrom: FROM,
      figures: [
        { label: "NSITF", value: "1% of pay", source: "OFFICIAL" },
        { label: "ITF", value: "1% of pay", source: "SECONDARY", note: "Applies to employers with 5 or more staff or a turnover of ₦50 million: confirm eligibility." },
        { label: "Medical NHF", value: "0% (not provided)", source: "PROPOSAL" },
        { label: "Insurance, uniform kits, recruitment and training, leave reliever, outsourcing leave allowance", value: "0% each: set explicitly, nothing inherited", source: "PROPOSAL", note: "These are company-specific loadings. Enter them in the ordinary way when the company has agreed them." },
      ],
      toConfirm: ["Whether the company must pay ITF at all (5 or more staff, or turnover of ₦50 million)."],
      needsEntry: [],
      input: {
        version: "2026.1-STARTER",
        itfPct: 1,
        nsitfPct: 1,
        nhfMedicalPct: 0,
        insurancePct: 0,
        uniformKitsPct: 0,
        recruitmentTrainingPct: 0,
        leaveRelieverPct: 0,
        outsourcingLeaveAllowancePct: 0,
        effectiveFrom: FROM,
      },
    },
    {
      kind: "PAYROLL",
      title: "Payroll rule (proposals your company confirms)",
      effectiveFrom: FROM,
      figures: [
        { label: "Pay for part of a month", value: "30-day basis", source: "PROPOSAL" },
        { label: "Overtime", value: "1.5 times, on approved scheduled hours", source: "PROPOSAL" },
        { label: "Recoverable non-statutory deductions", value: "at most one third (33.33%) of gross", source: "PROPOSAL" },
        { label: "Hours in a standard day", value: "8 (a technical fallback: used only to flag, never to pay overtime)", source: "PROPOSAL" },
        { label: "Voluntary NHF", value: `${NHF_STANDARD_RATE_PCT}% of basic, only for staff who opt in`, source: "PROFESSIONAL_SUMMARY" },
      ],
      toConfirm: ["Whether statutory deductions count inside the one-third cap."],
      needsEntry: [
        { field: "defaultOperativeSharePct", label: "Operative share of the contract price (%)", hint: "Your commercial terms decide this. The pack does not supply a figure." },
        { field: "maxOvertimeHoursPerMonth", label: "Most overtime hours a person may work in a month", hint: "Your policy decides this. The pack does not supply a figure." },
        { field: "backOfficeChargePct", label: "Back-office charge (%)", hint: "Your commercial terms decide this. The pack does not supply a figure." },
      ],
      input: {
        version: "2026.1-STARTER",
        prorationBasis: "FIXED_30",
        standardHoursPerDay: 8,
        overtimeMultiplier: 1.5,
        maxDeductionPctOfGross: 33.33,
        nhfEmployeeRatePct: NHF_STANDARD_RATE_PCT,
        effectiveFrom: FROM,
      },
    },
  ];
}

export const packDraftFor = (kind: PackKind): PackDraftDef => nigeria2026Pack().find((d) => d.kind === kind)!;

/** True once the re-verify date has passed: every unverified or activated figure should be checked again. */
export const reverifyOverdue = (today: string): boolean => today > REVERIFY_BY;
