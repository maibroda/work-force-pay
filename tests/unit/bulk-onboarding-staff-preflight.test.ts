import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, TEMPLATE_VERSION } from "@/lib/bulk-onboarding/schema";
import { staffPreflight, type StaffPreflightReference } from "@/lib/bulk-onboarding/staff-preflight";
import { validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding 3b-4a, the pre-flight before the guards are posted (docs/plans/bulk-onboarding-3b4-guards-posting.md, sections 2 and 3, and the founder's answers of 2026-12-18 and 2026-12-19).
 * It reads and decides, and writes nothing. It REFUSES the whole step, naming rows and columns only, when: a guard has no contract rate in force and no personal gross (the 3b-3 warning becomes a
 * refusal here, and it is the SAME rule as the checker's, shared and not copied); a guard on a "Rotating" shift has no shift mapping; a staff number is not in the company's numbering format, repeats within
 * the file, or already belongs to someone in the company who this batch did not make; or a NIN is already held by a different person in the company. A guard this batch already posted (a re-post after a
 * failure) is recognised and skipped, so posting again resumes. Pure: invented data only (the fictional two-client sample); no message repeats a name, NIN or account number.
 * In the sample, GUARDS rows 2-15 are staff numbers EMP-0001 to EMP-0014; row 6 (EMP-0005, an LBP Supervisor) has a personal gross; rows 10-14 are HEL Guards and row 15 the HEL Team Lead.
 */
const RATE = (clientCode: string, gradeName: string, effectiveFrom = "2026-01-01", effectiveTo: string | null = null) => ({ clientCode, gradeName, effectiveFrom, effectiveTo });
const ALL = () => [RATE("LBP", "Guard"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")];
const REF = (over: Partial<StaffPreflightReference> = {}): StaffPreflightReference => ({
  today: "2026-12-09",
  contractRates: ALL(),
  shiftMapping: null,
  numberRule: { prefix: "EMP", separator: "-", digits: 4 },
  existingNumbers: new Map(),
  ninHolders: new Map(),
  accountHolders: new Map(),
  ...over,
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
const codes = (p: ParsedWorkbook, ref: StaffPreflightReference, code: string) => staffPreflight(p, ref).refusals.filter((r) => r.code === code);
const rowsOf = (p: ParsedWorkbook, ref: StaffPreflightReference, code: string) => codes(p, ref, code).map((r) => r.row);

describe("a clean workbook passes", () => {
  it("the sample with a rate for every client and grade and numbers in the company's format has no refusal", () => {
    const r = staffPreflight(fromSample(), REF());
    expect(r.refusals).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

describe("a guard with no contract rate and no personal gross is refused (the 3b-3 warning, now a refusal)", () => {
  it("refuses exactly the guard whose client and grade have no rate, naming client and grade", () => {
    const rates = ALL().filter((x) => !(x.clientCode === "HEL" && x.gradeName === "Team Lead"));
    const found = codes(fromSample(), REF({ contractRates: rates }), "NO_CONTRACT_RATE");
    expect(found.map((f) => f.row)).toEqual([15]);
    expect(found[0].message).toContain("HEL");
    expect(found[0].message).toContain("Team Lead");
    expect(staffPreflight(fromSample(), REF({ contractRates: rates })).ok).toBe(false);
  });

  it("refuses every guard of a client with no rate at all, and only theirs", () => {
    expect(rowsOf(fromSample(), REF({ contractRates: ALL().filter((x) => x.clientCode !== "HEL") }), "NO_CONTRACT_RATE")).toEqual([10, 11, 12, 13, 14, 15]);
  });

  it("is excused by a personal gross (row 6 has one and no Supervisor rate exists)", () => {
    expect(rowsOf(fromSample(), REF(), "NO_CONTRACT_RATE")).toEqual([]);
  });

  it("is excused for a guard who has left (status Exited)", () => {
    expect(rowsOf(edit(15, { status: "Exited", exit_date: "2026-06-30" }), REF({ contractRates: ALL().filter((x) => x.gradeName !== "Team Lead") }), "NO_CONTRACT_RATE")).toEqual([]);
  });

  it("matches client and grade ignoring case and spaces", () => {
    expect(rowsOf(fromSample(), REF({ contractRates: [RATE("lbp", " guard "), RATE("hel", "GUARD"), RATE("Hel", "team lead")] }), "NO_CONTRACT_RATE")).toEqual([]);
  });

  it("judges the rate on the later of the deployment date and today, like the checker", () => {
    const ref = REF({ contractRates: [RATE("LBP", "Guard", "2027-01-01"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")] });
    expect(rowsOf(fromSample(), ref, "NO_CONTRACT_RATE")).toEqual([2, 3, 4, 5, 7, 8, 9]);
  });

  it("AGREES with the checker: on every scenario it refuses exactly the rows the checker warns about (one rule, not two)", () => {
    const check: ReferenceData = {
      today: "2026-12-09", company: { payDay: 28, prorationBasis: "Calendar days" }, grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"], payrollGroups: ["Group A", "Group B"], paymentBatches: ["Batch 1", "Batch 2"], pfas: [],
      existing: { clients: new Set(["LBP", "HEL"]), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map() },
    };
    const scenarios = [ALL(), ALL().filter((x) => x.clientCode !== "HEL"), [RATE("LBP", "Guard", "2027-01-01"), RATE("HEL", "Guard"), RATE("HEL", "Team Lead")], [RATE("LBP", "Guard", "2025-01-01", "2026-06-30"), RATE("HEL", "Guard")], []];
    for (const rates of scenarios) {
      const warned = validateOnboarding(fromSample(), { ...check, contractRates: rates }).issues.filter((i) => i.code === "NO_CONTRACT_RATE").map((i) => i.row);
      expect(rowsOf(fromSample(), REF({ contractRates: rates }), "NO_CONTRACT_RATE")).toEqual(warned);
    }
  });
});

describe("a guard on a Rotating shift needs a shift mapping for their site", () => {
  it("refuses a Rotating guard when nothing is mapped", () => {
    expect(rowsOf(edit(10, { shift: "Rotating" }), REF(), "ROTATING_UNMAPPED")).toEqual([10]);
  });

  it("accepts it once the site is mapped to Day, Night or Full, ignoring case", () => {
    for (const to of ["Day", "Night", "Full"]) expect(rowsOf(edit(10, { shift: "Rotating" }), REF({ shiftMapping: { "hel-estate": to } }), "ROTATING_UNMAPPED")).toEqual([]);
  });

  it("refuses when the site is mapped to something that is not Day, Night or Full, or the mapping is for another site", () => {
    expect(rowsOf(edit(10, { shift: "Rotating" }), REF({ shiftMapping: { "HEL-ESTATE": "Sometimes" } }), "ROTATING_UNMAPPED")).toEqual([10]);
    expect(rowsOf(edit(10, { shift: "Rotating" }), REF({ shiftMapping: { "LBP-HQ": "Day" } }), "ROTATING_UNMAPPED")).toEqual([10]);
  });

  it("does not ask for a mapping for Day, Night or blank shifts", () => {
    expect(rowsOf(edit(3, { shift: "" }), REF(), "ROTATING_UNMAPPED")).toEqual([]);
    expect(rowsOf(fromSample(), REF(), "ROTATING_UNMAPPED")).toEqual([]);
  });
});

describe("a staff number must be in the company's numbering format", () => {
  it("accepts prefix, separator and at least the set number of digits (a longer number is fine once the counter passes it)", () => {
    expect(rowsOf(edit(2, { staff_no: "EMP-12345" }), REF(), "STAFF_NUMBER_FORMAT")).toEqual([]);
  });

  it("refuses a wrong prefix, wrong separator, too few digits, letters in the digits and a blank", () => {
    for (const bad of ["XYZ-0001", "EMP_0001", "EMP-001", "EMP-00A1", "EMP0001", "emp-0001", ""]) expect(rowsOf(edit(2, { staff_no: bad }), REF(), "STAFF_NUMBER_FORMAT"), bad).toEqual([2]);
  });

  it("works for a company whose rule has no prefix (digits only)", () => {
    const ref = REF({ numberRule: { prefix: "", separator: "-", digits: 6 } });
    // only row 2 is looked at: the other sample rows keep their EMP- numbers, which this company's rule rightly refuses
    expect(rowsOf(edit(2, { staff_no: "000123" }), ref, "STAFF_NUMBER_FORMAT")).not.toContain(2);
    expect(rowsOf(edit(2, { staff_no: "EMP-0001" }), ref, "STAFF_NUMBER_FORMAT")).toContain(2);
  });

  it("treats the prefix and separator as plain text, not as a pattern", () => {
    const ref = REF({ numberRule: { prefix: "E.P", separator: "+", digits: 3 } });
    expect(rowsOf(edit(2, { staff_no: "E.P+001" }), ref, "STAFF_NUMBER_FORMAT")).not.toContain(2);
    expect(rowsOf(edit(2, { staff_no: "EXP+001" }), ref, "STAFF_NUMBER_FORMAT")).toContain(2);
  });
});

describe("a staff number must be new to the company", () => {
  it("refuses the second use of a number within the file, not the first", () => {
    expect(rowsOf(edit(4, { staff_no: "EMP-0001" }), REF(), "STAFF_NUMBER_REPEATED")).toEqual([4]);
  });

  it("refuses a number that already belongs to someone in the company and was not made by this batch", () => {
    const ref = REF({ existingNumbers: new Map([["EMP-0003", { fromThisBatch: false }]]) });
    const found = codes(fromSample(), ref, "STAFF_NUMBER_TAKEN");
    expect(found.map((f) => f.row)).toEqual([4]);
    expect(staffPreflight(fromSample(), ref).ok).toBe(false);
  });

  it("recognises a guard this batch already posted and skips every check for that row, so a re-post resumes", () => {
    const ref = REF({
      existingNumbers: new Map([["EMP-0003", { fromThisBatch: true }]]),
      contractRates: ALL().filter((x) => !(x.clientCode === "LBP")), // would refuse row 4 for no rate if it were not already posted
    });
    const p = edit(4, { shift: "Rotating" });
    const refused = staffPreflight(p, ref).refusals.filter((r) => r.row === 4);
    expect(refused).toEqual([]);
  });
});

describe("a NIN already held by a different person in the company", () => {
  const nin = (row: number) => fromSample().sheets.GUARDS.rows.find((r) => r.row === row)!.values.nin;

  it("is refused, naming the holder's staff number only", () => {
    const ref = REF({ ninHolders: new Map([[nin(3), "EMP-9001"]]) });
    const found = codes(fromSample(), ref, "NIN_HELD");
    expect(found.map((f) => f.row)).toEqual([3]);
    expect(found[0].message).toContain("EMP-9001");
    expect(found[0].message).not.toContain(nin(3));
  });

  it("is excused when the holder is the same guard this batch already posted", () => {
    const ref = REF({ ninHolders: new Map([[nin(3), "EMP-0002"]]), existingNumbers: new Map([["EMP-0002", { fromThisBatch: true }]]) });
    expect(rowsOf(fromSample(), ref, "NIN_HELD")).toEqual([]);
  });

  it("is not raised for a blank NIN (a blank is not a key)", () => {
    expect(rowsOf(edit(2, { nin: "" }), REF({ ninHolders: new Map([["", "EMP-9001"]]) }), "NIN_HELD")).toEqual([]);
  });
});

describe("an exact duplicate bank account blocks the whole step (the founder's decision for 3b: staff number, NIN or account)", () => {
  const accountOf = (row: number) => fromSample().sheets.GUARDS.rows.find((r) => r.row === row)!.values.account_no;

  it("refuses an account already held by a different person in the company, without repeating the number", () => {
    const ref = REF({ accountHolders: new Map([[accountOf(3), "EMP-9001"]]) });
    const found = codes(fromSample(), ref, "ACCOUNT_HELD");
    expect(found.map((f) => f.row)).toEqual([3]);
    expect(found[0].column).toBe("Account number (NUBAN)");
    expect(JSON.stringify(found)).not.toContain(accountOf(3));
    expect(staffPreflight(fromSample(), ref).ok).toBe(false);
  });

  it("refuses the second row that uses an account already used on an earlier row", () => {
    const p = edit(3, { account_no: accountOf(2) });
    expect(rowsOf(p, REF(), "ACCOUNT_REPEATED")).toEqual([3]);
    expect(JSON.stringify(staffPreflight(p, REF()).refusals)).not.toContain(accountOf(2));
  });

  it("still counts the account of a guard this batch already made, so a re-post cannot add a second person on it", () => {
    const p = edit(3, { account_no: accountOf(2) });
    const ref = REF({ existingNumbers: new Map([["EMP-0001", { fromThisBatch: true }]]) });
    expect(rowsOf(p, ref, "ACCOUNT_REPEATED")).toEqual([3]);
  });

  it("does not treat blank account numbers as a duplicate", () => {
    const p = edit(3, { account_no: "" }, edit(2, { account_no: "" }));
    expect(rowsOf(p, REF({ accountHolders: new Map([["", "EMP-9001"]]) }), "ACCOUNT_HELD")).toEqual([]);
    expect(rowsOf(p, REF(), "ACCOUNT_REPEATED")).toEqual([]);
  });
});

describe("what the pre-flight never does", () => {
  it("repeats no name, NIN, account number or PIN in any message, however many refusals there are", () => {
    const ref = REF({
      contractRates: [],
      numberRule: { prefix: "ZZZ", separator: "/", digits: 8 },
      existingNumbers: new Map([["EMP-0002", { fromThisBatch: false }]]),
      ninHolders: new Map([[fromSample().sheets.GUARDS.rows[4].values.nin, "EMP-9001"]]),
    });
    const p = edit(10, { shift: "Rotating" });
    const result = staffPreflight(p, ref);
    expect(result.refusals.length).toBeGreaterThan(20);
    const text = result.refusals.map((r) => r.message).join(" ");
    for (const row of p.sheets.GUARDS.rows) for (const k of ["nin", "account_no", "rsa_pin", "surname", "first_name", "account_name"]) if (row.values[k]) expect(text, `${k} of row ${row.row}`).not.toContain(row.values[k]);
  });

  it("returns the refusals in row order, then code, so the list is stable", () => {
    const ref = REF({ contractRates: [], numberRule: { prefix: "ZZZ", separator: "/", digits: 8 } });
    const r = staffPreflight(fromSample(), ref).refusals;
    const sorted = [...r].sort((a, b) => a.row - b.row || a.code.localeCompare(b.code));
    expect(r).toEqual(sorted);
  });

  it("changes nothing in the workbook it is given", () => {
    const p = fromSample();
    const copy = JSON.parse(JSON.stringify(p));
    staffPreflight(p, REF({ contractRates: [] }));
    expect(p).toEqual(copy);
  });
});
