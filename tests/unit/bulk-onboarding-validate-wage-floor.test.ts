import { describe, expect, it } from "vitest";
import { toKobo } from "@/lib/money-exact";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding 3b-3, the wage-floor warning inside the workbook check (docs/plans/minimum-wage-onboarding-warning.md). No database: the company's minimum wage rule and contract rates are handed
 * in as plain data, like every other fact the checker needs. Invented figures only (floor 70,000.00 a month, Lagos 85,000.00, rate 95,000.00 x 70%).
 */
const WAGE = (over: Partial<NonNullable<ReferenceData["wageFloor"]>> = {}): NonNullable<ReferenceData["wageFloor"]> => ({
  applies: true,
  rules: [{
    effectiveFrom: "2024-07-19", effectiveTo: null, verified: true,
    rule: { version: "T1", effectiveFrom: "2024-07-19", jurisdiction: "Test", monthlyAmount: "70000.00", stateAmounts: [{ state: "Lagos", monthlyAmount: "85000.00" }], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "" },
  }],
  rates: [{ clientCode: "LBP", gradeName: "Guard", agreedRate: toKobo("95000.00"), sharePct: "70", effectiveFrom: "2026-01-01", effectiveTo: null }],
  categoryCodes: new Map([["guard", "GUARD"], ["supervisor", "SUP"], ["team lead", "TL"]]),
  ...over,
});
const REF = (wage: ReferenceData["wageFloor"] | undefined, existing: Partial<ReferenceData["existing"]> = {}): ReferenceData => ({
  today: "2026-12-17",
  company: { payDay: 28, prorationBasis: "Calendar days" },
  grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"],
  payrollGroups: ["Group A", "Group B"],
  paymentBatches: ["Batch 1", "Batch 2"],
  pfas: [],
  existing: { clients: new Set(), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map(), ...existing },
  ...(wage === undefined ? {} : { wageFloor: wage }),
});
function fromSample(): ParsedWorkbook {
  const sheets = {} as ParsedWorkbook["sheets"];
  for (const d of sheetDefs()) {
    sheets[d.key] = { present: true, missingHeadings: [], rows: SAMPLE[d.key].map((r, i) => ({ row: i + 2, values: Object.fromEntries(d.fields.map((f) => [f.key, String(r[f.key] ?? "")])) })) };
  }
  return { meta: { templateVersion: "1.0.0", schemaHash: schemaHash(), modules: [], generatedAt: "2026-12-09T08:00:00.000Z" }, sheets, fatal: [] };
}
const edit = (sheet: SheetKey, row: number, changes: Record<string, string>, base = fromSample()): ParsedWorkbook => {
  Object.assign(base.sheets[sheet].rows.find((r) => r.row === row)!.values, changes);
  return base;
};
// the sample's guard rows start at row 2. Rows 2-5 are LBP-HQ Guards, row 6 the LBP-HQ Supervisor (personal gross 230,000), rows 7-9 LBP-IKJ Guards (both sites are in Lagos), rows 10-15 are Harbour Estates (no rate held).

describe("the warning in the workbook check", () => {
  const r = validateOnboarding(fromSample(), REF(WAGE()));
  const w = r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE");

  it("warns on each Lagos guard whose rate x share is below the Lagos floor, on the guard's own row", () => {
    expect(w.map((i) => i.row)).toEqual([2, 3, 4, 5, 7, 8, 9]);
    for (const i of w) expect(i).toMatchObject({ sheet: "GUARDS", severity: "WARNING", code: "BELOW_MINIMUM_WAGE" });
    expect(w[0].message).toContain("NGN 66,500.00");
    expect(w[0].message).toContain("NGN 18,500.00 below");
    expect(w[0].message).toContain("NGN 85,000.00");
  });

  it("is a warning only: no error is added, the totals count the warnings, and the sample is otherwise unchanged", () => {
    expect(r.totalErrors).toBe(0);
    const plain = validateOnboarding(fromSample(), REF(undefined));
    expect(r.totalWarnings).toBe(plain.totalWarnings + 7);
    expect(r.sheets.GUARDS.warnings).toBe(plain.sheets.GUARDS.warnings + 7);
    expect(r.issues.filter((i) => i.code !== "BELOW_MINIMUM_WAGE")).toEqual(plain.issues);
  });

  it("does not warn on the supervisor with a personal gross of 230,000.00, and says how many could not be compared", () => {
    expect(w.some((i) => i.row === 6)).toBe(false);
    expect(r.wageFloor).toEqual({ state: "ON", compared: 8, warned: 7, noRate: 6, components: 0, noRule: 0, existing: 0, left: 0 });
  });

  it("puts no personal identifier in a message (no NIN, account number or name)", () => {
    for (const i of w) {
      expect(i.message).not.toMatch(/\b\d{10,11}\b/);
      expect(i.message).not.toMatch(/Adeyemi|Okafor|Tunde/);
    }
  });

  it("with no wage data at all the check does nothing and the result carries no wage line (every earlier caller is unchanged)", () => {
    const plain = validateOnboarding(fromSample(), REF(undefined));
    expect(plain.issues.some((i) => i.code === "BELOW_MINIMUM_WAGE")).toBe(false);
    expect(plain.wageFloor).toBeNull();
  });
});

describe("what the check leaves alone", () => {
  it("a guard already in the company is skipped (the row only updates them) and counted", () => {
    const r = validateOnboarding(fromSample(), REF(WAGE(), { employees: new Set(["EMP-0001"]) }));
    expect(r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE").map((i) => i.row)).toEqual([3, 4, 5, 7, 8, 9]);
    expect(r.wageFloor).toMatchObject({ warned: 6, existing: 1 });
  });

  it("an exited guard is skipped and counted", () => {
    const r = validateOnboarding(edit("GUARDS", 2, { status: "Exited", exit_date: "2026-06-30" }), REF(WAGE()));
    expect(r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE").map((i) => i.row)).not.toContain(2);
    expect(r.wageFloor).toMatchObject({ warned: 6, left: 1 });
  });

  it("switched off or no rule: nothing is warned and the summary says why", () => {
    const off = validateOnboarding(fromSample(), REF(WAGE({ applies: false })));
    expect(off.issues.some((i) => i.code === "BELOW_MINIMUM_WAGE")).toBe(false);
    expect(off.wageFloor).toMatchObject({ state: "OFF", compared: 0, warned: 0 });
    const none = validateOnboarding(fromSample(), REF(WAGE({ rules: [] })));
    expect(none.issues.some((i) => i.code === "BELOW_MINIMUM_WAGE")).toBe(false);
    expect(none.wageFloor).toMatchObject({ state: "NO_RULE", compared: 0, warned: 0 });
  });

  it("a rule that names counted components is not checked here, and the summary counts the guards left unchecked", () => {
    const wage = WAGE();
    wage.rules = [{ ...wage.rules[0], rule: { ...wage.rules[0].rule, countedComponents: ["BASIC"] } }];
    const r = validateOnboarding(fromSample(), REF(wage));
    expect(r.issues.some((i) => i.code === "BELOW_MINIMUM_WAGE")).toBe(false);
    expect(r.wageFloor).toMatchObject({ state: "ON", warned: 0, components: 14 });
  });

  it("a row whose site is unknown (already an error) is not also judged", () => {
    const r = validateOnboarding(edit("GUARDS", 2, { site_code: "NOWHERE" }), REF(WAGE()));
    expect(r.issues.some((i) => i.code === "UNKNOWN_SITE" && i.row === 2)).toBe(true);
    expect(r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE").map((i) => i.row)).not.toContain(2);
  });

  it("a personal gross that is not a clean amount does not crash it; the existing row check reports it", () => {
    const r = validateOnboarding(edit("GUARDS", 6, { gross_override: "abc" }), REF(WAGE()));
    expect(r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE").map((i) => i.row)).not.toContain(6);
  });

  it("a blank or impossible deployment date does not crash it (the existing checks report it)", () => {
    const r = validateOnboarding(edit("GUARDS", 2, { deployment_date: "" }), REF(WAGE()));
    expect(r.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE").map((i) => i.row)).not.toContain(2);
  });
});

describe("the site's state", () => {
  it("comes from the SITES_QUOTA sheet for a new site, not from the guard's state of residence", () => {
    // the guard on row 9 lives in Ogun but works at a Lagos site, so the Lagos floor of 85,000.00 applies
    const r = validateOnboarding(fromSample(), REF(WAGE()));
    const row9 = r.issues.find((i) => i.code === "BELOW_MINIMUM_WAGE" && i.row === 9)!;
    expect(row9.message).toContain("in Lagos");
    expect(row9.message).toContain("NGN 85,000.00");
  });

  it("comes from the stored site for a site the company already has", () => {
    const p = fromSample();
    p.sheets.SITES_QUOTA.rows = p.sheets.SITES_QUOTA.rows.filter((x) => x.values.site_code !== "LBP-HQ");
    const r = validateOnboarding(p, REF(WAGE({ siteStates: new Map([["LBP-HQ", "Ogun"]]) }), { sites: new Map([["LBP-HQ", "LBP"]]) }));
    const row2 = r.issues.find((i) => i.code === "BELOW_MINIMUM_WAGE" && i.row === 2)!;
    expect(row2.message).toContain("NGN 3,500.00 below"); // Ogun has no state amount: the national 70,000.00
    expect(row2.message).not.toContain("in Ogun");
  });
});
