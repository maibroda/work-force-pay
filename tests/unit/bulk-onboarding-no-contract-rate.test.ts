import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding 3b-3, "no contract rate for the client and grade" (docs/plans/bulk-onboarding-3b-staff.md, section 0, answer 2 and section 9; the founder's word of 2026-12-18: a WARNING at upload and a refusal when the guards are posted).
 * A new guard who has no personal gross is paid from the contract rate for their client and grade (`resolve` in src/server/services/rates.ts); with none, the pay run cannot pay them. The check
 * judges the rate in force on the later of the deployment date and today (the day the wage-floor warning judges, so the two agree) and runs whether or not the company has a minimum wage rule.
 * It is a WARNING, never an error: contract rates are entered by hand after the clients are posted, and posting needs a batch without errors, so an error could never clear (a part-way failed post could not
 * be resumed). The refusal belongs to posting the guards (3b-4). A client that is only on this workbook gets the same warning.
 * Pure: no database, invented data only (the fictional two-client sample). It does not repeat any personal value. LBP and HEL are in the company here unless a test says otherwise.
 */
const RATE = (clientCode: string, gradeName: string, effectiveFrom = "2026-01-01", effectiveTo: string | null = null) => ({ clientCode, gradeName, effectiveFrom, effectiveTo });
/** A rate for every client and grade the sample's guards without a personal gross use. */
const ALL = () => [RATE("LBP", "Guard"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")];
const REF = (contractRates: ReferenceData["contractRates"], existing: Partial<ReferenceData["existing"]> = {}): ReferenceData => ({
  today: "2026-12-09",
  company: { payDay: 28, prorationBasis: "Calendar days" },
  grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"],
  payrollGroups: ["Group A", "Group B"],
  paymentBatches: ["Batch 1", "Batch 2"],
  pfas: [],
  existing: { clients: new Set(["LBP", "HEL"]), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map(), ...existing },
  ...(contractRates ? { contractRates } : {}),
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
const found = (p: ParsedWorkbook, ref: ReferenceData) => validateOnboarding(p, ref).issues.filter((i) => i.code === "NO_CONTRACT_RATE");
const rowsOf = (p: ParsedWorkbook, ref: ReferenceData) => found(p, ref).map((i) => i.row);
// In the sample: GUARDS rows 2-5 and 7-9 are LBP Guards, row 6 (EMP-0005) is an LBP Supervisor with a personal gross, rows 10-14 are HEL Guards and row 15 is the HEL Team Lead (HEL deploys 2026-03-02, LBP 2026-01-12).

describe("a new guard with no contract rate for their client and grade", () => {
  it("is not checked at all when the caller passes no contract rates (every existing caller is unchanged)", () => {
    expect(found(fromSample(), REF(undefined))).toHaveLength(0);
  });

  it("is not raised when every client and grade has a rate in force", () => {
    expect(found(fromSample(), REF(ALL()))).toHaveLength(0);
  });

  it("is a warning on exactly that guard's row, naming the client and the grade", () => {
    const rates = ALL().filter((r) => !(r.clientCode === "HEL" && r.gradeName === "Team Lead"));
    const issues = found(fromSample(), REF(rates));
    expect(issues.map((i) => i.row)).toEqual([15]);
    expect(issues[0].severity).toBe("WARNING");
    expect(issues[0].sheet).toBe("GUARDS");
    expect(issues[0].message).toContain("HEL");
    expect(issues[0].message).toContain("Team Lead");
  });

  it("is a warning on every guard of a client that has no rate at all (and only theirs)", () => {
    const rows = rowsOf(fromSample(), REF(ALL().filter((r) => r.clientCode !== "HEL")));
    expect(rows).toEqual([10, 11, 12, 13, 14, 15]);
  });

  it("matches the client and grade ignoring case and spaces", () => {
    expect(found(fromSample(), REF([RATE("lbp", " guard "), RATE("hel", "GUARD"), RATE("Hel", "team lead")]))).toHaveLength(0);
  });

  it("is a warning when the only rate starts after the day judged (today, 2026-12-09, for a guard deployed earlier)", () => {
    expect(rowsOf(fromSample(), REF([RATE("LBP", "Guard", "2027-01-01"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")]))).toEqual([2, 3, 4, 5, 7, 8, 9]);
  });

  it("is a warning when the only rate ended before the day judged", () => {
    expect(rowsOf(fromSample(), REF([RATE("LBP", "Guard", "2026-01-01", "2026-06-30"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")]))).toEqual([2, 3, 4, 5, 7, 8, 9]);
  });

  it("is not raised when a rate is in force and an older one has ended", () => {
    expect(found(fromSample(), REF([RATE("LBP", "Guard", "2025-01-01", "2025-12-31"), RATE("LBP", "Guard", "2026-01-01"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")]))).toHaveLength(0);
  });

  it("is not raised for a guard with a personal gross, who is paid that gross (row 6, the LBP Supervisor, has no LBP Supervisor rate)", () => {
    expect(rowsOf(fromSample(), REF(ALL()))).not.toContain(6);
    // the same guard without the personal gross has nothing to be paid from
    const p = edit("GUARDS", 6, { gross_override: "", override_reason: "" });
    expect(rowsOf(p, REF(ALL()))).toContain(6);
  });

  it("is not raised for a person already in the company, whose row only updates them", () => {
    const rates = ALL().filter((r) => !(r.clientCode === "HEL" && r.gradeName === "Team Lead"));
    expect(rowsOf(fromSample(), REF(rates, { employees: new Set(["EMP-0014"]) }))).toEqual([]);
  });

  it("is not raised for a guard who has already left", () => {
    const rates = ALL().filter((r) => !(r.clientCode === "HEL" && r.gradeName === "Team Lead"));
    const p = edit("GUARDS", 15, { status: "Exited", exit_date: "2026-06-30" });
    expect(rowsOf(p, REF(rates))).toEqual([]);
  });

  it("is not raised as well when the client itself is unknown (the unknown client is the one error to fix first)", () => {
    const p = edit("GUARDS", 2, { client_code: "ZZZ" });
    expect(rowsOf(p, REF(ALL()))).not.toContain(2);
    expect(validateOnboarding(p, REF(ALL())).issues.some((i) => i.code === "UNKNOWN_CLIENT" && i.row === 2)).toBe(true);
  });

  it("for a client that is new on this workbook is the same warning, so the batch can still be checked clean of errors and its clients posted", () => {
    const ref = REF([], { clients: new Set() }); // no rates, and neither client is in the company yet
    const result = validateOnboarding(fromSample(), ref);
    const warnings = result.issues.filter((i) => i.code === "NO_CONTRACT_RATE");
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.every((n) => n.severity === "WARNING" && n.sheet === "GUARDS")).toBe(true);
    expect(warnings.map((n) => n.row)).not.toContain(6); // the guard with a personal gross
    expect(result.issues.filter((i) => i.severity === "ERROR" && i.code === "NO_CONTRACT_RATE")).toHaveLength(0);
  });

  it("adds no error (the upload stays postable), and the message repeats no personal value", () => {
    const rates = ALL().filter((r) => !(r.clientCode === "HEL" && r.gradeName === "Team Lead"));
    const withGap = validateOnboarding(fromSample(), REF(rates));
    expect(withGap.totalErrors).toBe(validateOnboarding(fromSample(), REF(ALL())).totalErrors);
    const g = fromSample().sheets.GUARDS.rows.find((r) => r.row === 15)!.values;
    const text = JSON.stringify(found(fromSample(), REF(rates)));
    for (const secret of [g.nin, g.account_no, g.rsa_pin, g.phone, g.dob, g.surname, g.first_name]) expect(text).not.toContain(secret);
  });
});
