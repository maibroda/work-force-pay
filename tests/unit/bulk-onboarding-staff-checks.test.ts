import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding 3b-3, the staff row checks (docs/plans/bulk-onboarding-3b-staff.md, sections 0 and 2). Pure: no database, invented data only (the fictional two-client sample).
 *   - a fixed-amount salary structure cannot be combined with a personal gross (founder Q4, 2026-12-09): an ERROR row;
 *   - a person who looks like one already in the file or the company (same name and date of birth, but no exact match on staff number, NIN or account) is a WARNING;
 *   - no report ever repeats a full NIN, bank account number or RSA PIN.
 */
const REF = (existing: Partial<ReferenceData["existing"]> = {}): ReferenceData => ({
  today: "2026-12-09",
  company: { payDay: 28, prorationBasis: "Calendar days" },
  grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"],
  payrollGroups: ["Group A", "Group B"],
  paymentBatches: ["Batch 1", "Batch 2"],
  pfas: [],
  existing: { clients: new Set(), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map(), ...existing },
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
const issuesOf = (p: ParsedWorkbook, ref = REF()) => validateOnboarding(p, ref).issues;
const has = (p: ParsedWorkbook, code: string, row?: number, ref = REF()) => issuesOf(p, ref).filter((i) => i.code === code && (row === undefined || i.row === row));

// In the sample: GUARDS row 6 is EMP-0005, an LBP Supervisor with a personal gross of 230,000; SALARY_STRUCTURE row 4 is LBP / Supervisor in "Gross and % split" mode.

describe("a fixed-amount structure with a personal gross", () => {
  it("is not raised in the sample, where the guard with a personal gross has a gross-and-percent structure", () => {
    expect(has(fromSample(), "FIXED_AMOUNT_WITH_OVERRIDE")).toHaveLength(0);
  });

  it("is an error on the guard's row once that client and grade's structure is entered as component amounts", () => {
    const p = edit("SALARY_STRUCTURE", 4, { entry_mode: "Component amounts" });
    const found = has(p, "FIXED_AMOUNT_WITH_OVERRIDE", 6);
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("ERROR");
    expect(found[0].sheet).toBe("GUARDS");
    expect(found[0].message).toContain("LBP");
    expect(found[0].message).toContain("Supervisor");
  });

  it("is not raised for a guard of that client and grade who has no personal gross", () => {
    const p = edit("SALARY_STRUCTURE", 4, { entry_mode: "Component amounts" });
    edit("GUARDS", 6, { gross_override: "", override_reason: "" }, p);
    expect(has(p, "FIXED_AMOUNT_WITH_OVERRIDE")).toHaveLength(0);
  });

  it("only looks at the structure of the guard's own client and grade", () => {
    // HEL / Team Lead is in component-amounts mode in the sample; an LBP guard with a personal gross is not affected by it
    expect(has(fromSample(), "FIXED_AMOUNT_WITH_OVERRIDE")).toHaveLength(0);
  });
});

describe("a possible duplicate person", () => {
  it("is a warning on the later row when two people in the file have the same name and date of birth but different staff numbers, NINs and accounts", () => {
    const p = edit("GUARDS", 3, { first_name: "Tunde", surname: "Adeyemi", dob: "1985-01-10" }); // row 2 is Tunde Adeyemi, born 1985-01-10
    const found = has(p, "POSSIBLE_DUPLICATE_PERSON");
    expect(found.map((i) => i.row)).toEqual([3]);
    expect(found[0].severity).toBe("WARNING");
    expect(found[0].message).toContain("row 2");
  });

  it("ignores spelling case, spaces and punctuation in the name", () => {
    const p = edit("GUARDS", 3, { first_name: "  TUNDE ", surname: "adeyemi-", dob: "1985-01-10" });
    expect(has(p, "POSSIBLE_DUPLICATE_PERSON", 3)).toHaveLength(1);
  });

  it("is not raised for the same name with another date of birth", () => {
    const p = edit("GUARDS", 3, { first_name: "Tunde", surname: "Adeyemi", dob: "1985-01-11" });
    expect(has(p, "POSSIBLE_DUPLICATE_PERSON")).toHaveLength(0);
  });

  it("is a warning against a person the company already has, named by staff number only", () => {
    const people = new Map([["tundeadeyemi|1985-01-10", "EMP-0900"]]);
    const found = has(fromSample(), "POSSIBLE_DUPLICATE_PERSON", 2, REF({ people }));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("EMP-0900");
  });

  it("is not raised when the staff number is the company's own person (the row updates that person)", () => {
    const people = new Map([["tundeadeyemi|1985-01-10", "EMP-0001"]]);
    const p = fromSample();
    expect(has(p, "POSSIBLE_DUPLICATE_PERSON", 2, REF({ people, employees: new Set(["EMP-0001"]) }))).toHaveLength(0);
  });

  it("is not raised in the sample", () => {
    expect(has(fromSample(), "POSSIBLE_DUPLICATE_PERSON")).toHaveLength(0);
  });
});

describe("a report never repeats a full identity or bank number", () => {
  it("leaves out the NIN, the account number and the RSA PIN from every issue, even when they are duplicated", () => {
    const nin = "12345678901";
    const account = "0123456789";
    const pin = "PEN123456789012";
    const p = edit("GUARDS", 2, { nin, account_no: account, bank_name: "GTBank", account_name: "TEST ONE", rsa_pin: pin, pfa: "" });
    edit("GUARDS", 3, { nin, account_no: account, bank_name: "GTBank", account_name: "TEST TWO", rsa_pin: pin, pfa: "" }, p);
    const ref = REF({ accounts: new Map([[account, "EMP-0900"]]) });
    const issues = issuesOf(p, ref);
    // the checks that look at those values did fire, so the test is not vacuous
    expect(issues.some((i) => i.code === "DUPLICATE_NIN")).toBe(true);
    expect(issues.some((i) => i.code === "DUPLICATE_ACCOUNT")).toBe(true);
    expect(issues.some((i) => i.code === "ACCOUNT_IN_COMPANY")).toBe(true);
    const text = JSON.stringify(issues);
    expect(text).not.toContain(nin);
    expect(text).not.toContain(account);
    expect(text).not.toContain(pin);
    expect(text).not.toMatch(/\b\d{10,11}\b/); // no 10-digit account or 11-digit NIN, in any issue
  });
});
