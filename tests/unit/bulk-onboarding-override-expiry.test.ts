import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, TEMPLATE_VERSION, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding 3b-4, first step: the expiry of a personal gross from the workbook (docs/plans/bulk-onboarding-3b4-guards-posting.md, question 2, accepted by the founder on 2026-12-18; the
 * founder's rule of 2026-12-13, decision 8: every personal-gross adjustment from the workbook has an expiry date and is never permanent). The GUARDS sheet gets an "Override valid to" column; a gross
 * override without a date is an ERROR at check. Three small sanity checks go with it (assumptions, listed in the report for the founder): a date before the deployment date is an ERROR (the override would end
 * before the guard is deployed), a date already past is a WARNING (it would never apply), and a date with no override is a WARNING (it is ignored).
 * Pure: no database, invented data only (the fictional two-client sample). It never repeats a personal value.
 */
const REF = (): ReferenceData => ({
  today: "2026-12-09",
  company: { payDay: 28, prorationBasis: "Calendar days" },
  grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"],
  payrollGroups: ["Group A", "Group B"],
  paymentBatches: ["Batch 1", "Batch 2"],
  pfas: [],
  existing: { clients: new Set(["LBP", "HEL"]), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map() },
});
function fromSample(): ParsedWorkbook {
  const sheets = {} as ParsedWorkbook["sheets"];
  for (const d of sheetDefs()) {
    sheets[d.key] = { present: true, missingHeadings: [], rows: SAMPLE[d.key].map((r, i) => ({ row: i + 2, values: Object.fromEntries(d.fields.map((f) => [f.key, String(r[f.key] ?? "")])) })) };
  }
  return { meta: { templateVersion: TEMPLATE_VERSION, schemaHash: schemaHash(), modules: [], generatedAt: "2026-12-09T08:00:00.000Z" }, sheets, fatal: [] };
}
const edit = (row: number, changes: Record<string, string>, base = fromSample()): ParsedWorkbook => {
  Object.assign(base.sheets.GUARDS.rows.find((r) => r.row === row)!.values, changes);
  return base;
};
const issues = (p: ParsedWorkbook, code: string) => validateOnboarding(p, REF()).issues.filter((i) => i.code === code);
// In the sample, GUARDS row 6 (EMP-0005, an LBP Supervisor deployed 2026-01-12) is the one guard with a personal gross, 230,000.00, reason "Agreed at hire, above the structure".
const OVERRIDE_ROW = 6;
const OTHER_ROW = 2; // an LBP Guard with no personal gross

describe("the GUARDS sheet has an Override valid to column", () => {
  it("is on the sheet, right after the override reason, and a date column that is conditional", () => {
    const guards = sheetDefs().find((d) => d.key === ("GUARDS" as SheetKey))!;
    const keys = guards.fields.map((f) => f.key);
    expect(keys).toContain("override_valid_to");
    expect(keys.indexOf("override_valid_to")).toBe(keys.indexOf("override_reason") + 1);
    const f = guards.fields.find((x) => x.key === "override_valid_to")!;
    expect(f.type).toBe("date");
    expect(f.need).toBe("conditional");
  });

  it("changes the template version, so an old workbook is refused by the existing schema-hash check", () => {
    expect(TEMPLATE_VERSION).not.toBe("1.0.0");
  });
});

describe("a gross override from the workbook must carry an expiry date", () => {
  it("the sample's override row, given a date, has no expiry problem at all", () => {
    const p = edit(OVERRIDE_ROW, { override_valid_to: "2027-12-31" });
    expect(issues(p, "OVERRIDE_EXPIRY_MISSING")).toHaveLength(0);
    expect(issues(p, "OVERRIDE_EXPIRY_BEFORE_START")).toHaveLength(0);
    expect(issues(p, "OVERRIDE_EXPIRY_PASSED")).toHaveLength(0);
    expect(issues(p, "OVERRIDE_EXPIRY_UNUSED")).toHaveLength(0);
  });

  it("is an ERROR on exactly that row, naming the column, when the override has no date", () => {
    const p = edit(OVERRIDE_ROW, { override_valid_to: "" });
    const found = issues(p, "OVERRIDE_EXPIRY_MISSING");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ sheet: "GUARDS", row: OVERRIDE_ROW, severity: "ERROR" });
    expect(found[0].message).toContain("Override valid to");
  });

  it("makes the whole workbook have an error, so it cannot be posted", () => {
    const p = edit(OVERRIDE_ROW, { override_valid_to: "" });
    expect(validateOnboarding(p, REF()).totalErrors).toBeGreaterThan(0);
  });

  it("does not ask a guard with no override for a date", () => {
    expect(issues(fromSample(), "OVERRIDE_EXPIRY_MISSING")).toHaveLength(0);
  });

  it("does not raise the missing-date error twice when the override amount itself is wrong (the amount error stands alone)", () => {
    const p = edit(OVERRIDE_ROW, { gross_override: "0", override_valid_to: "" });
    expect(issues(p, "INVALID_VALUE").length).toBeGreaterThan(0);
    expect(issues(p, "OVERRIDE_EXPIRY_MISSING")).toHaveLength(1);
  });
});

describe("the expiry date must make sense", () => {
  it("a date before the deployment date (2026-01-12) is an ERROR", () => {
    const found = issues(edit(OVERRIDE_ROW, { override_valid_to: "2026-01-11" }), "OVERRIDE_EXPIRY_BEFORE_START");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: OVERRIDE_ROW, severity: "ERROR" });
  });

  it("the deployment date itself is allowed (a one-day override)", () => {
    expect(issues(edit(OVERRIDE_ROW, { override_valid_to: "2026-01-12" }), "OVERRIDE_EXPIRY_BEFORE_START")).toHaveLength(0);
  });

  it("a date already past (today is 2026-12-09) but after the deployment date is a WARNING, not an error", () => {
    const p = edit(OVERRIDE_ROW, { override_valid_to: "2026-06-30" });
    const found = issues(p, "OVERRIDE_EXPIRY_PASSED");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: OVERRIDE_ROW, severity: "WARNING" });
    expect(issues(p, "OVERRIDE_EXPIRY_BEFORE_START")).toHaveLength(0);
  });

  it("today itself is not past", () => {
    expect(issues(edit(OVERRIDE_ROW, { override_valid_to: "2026-12-09" }), "OVERRIDE_EXPIRY_PASSED")).toHaveLength(0);
  });

  it("a date with no override is a WARNING (ignored), on that row only", () => {
    const found = issues(edit(OTHER_ROW, { override_valid_to: "2027-06-30" }), "OVERRIDE_EXPIRY_UNUSED");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: OTHER_ROW, severity: "WARNING" });
  });
});

describe("what the new check never does", () => {
  it("adds no error to a workbook whose override row has a good date (the sample plus one date stays error-free as before)", () => {
    const before = validateOnboarding(fromSample(), REF()).totalErrors;
    const after = validateOnboarding(edit(OVERRIDE_ROW, { override_valid_to: "2027-12-31" }), REF()).totalErrors;
    expect(after).toBeLessThanOrEqual(before);
  });

  it("repeats no personal value in its messages (no name, no NIN, no account number)", () => {
    const p = edit(OVERRIDE_ROW, { override_valid_to: "" });
    const row = p.sheets.GUARDS.rows.find((r) => r.row === OVERRIDE_ROW)!.values;
    const text = issues(p, "OVERRIDE_EXPIRY_MISSING").map((i) => i.message).join(" ");
    for (const k of ["nin", "account_no", "first_name", "surname"]) if (row[k]) expect(text).not.toContain(row[k]);
  });
});
