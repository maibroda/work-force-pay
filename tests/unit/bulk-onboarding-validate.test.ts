import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { BULK_MAX_BYTES, BULK_MAX_ROWS, readOnboardingWorkbook, type ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, TEMPLATE_VERSION, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { buildTemplate, buildWorkbook } from "@/lib/bulk-onboarding/template";
import { ageOn, MAX_ISSUES, toIsoDate, validateOnboarding, type ReferenceData } from "@/lib/bulk-onboarding/validate";

/**
 * Bulk onboarding, phase 2 (docs/plans/bulk-onboarding.md): reading a filled workbook and checking it. No database: the company's existing records are handed in as plain data.
 * Invented data only (the fictional two-client sample of phase 1).
 */
const REF = (over: Partial<ReferenceData["existing"]> = {}, more: Partial<ReferenceData> = {}): ReferenceData => ({
  today: "2026-12-09",
  company: { payDay: 28, prorationBasis: "Calendar days" },
  grades: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"],
  payrollGroups: ["Group A", "Group B"],
  paymentBatches: ["Batch 1", "Batch 2"],
  pfas: [],
  existing: { clients: new Set(), contracts: new Map(), sites: new Map(), employees: new Set(), structures: new Set(), accounts: new Map(), ...over },
  ...more,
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
const codes = (p: ParsedWorkbook, ref = REF()) => validateOnboarding(p, ref).issues.map((i) => `${i.severity}:${i.sheet}:${i.code}`);
// the sample's guard rows start at row 2; row 2 is LBP / LBP-HQ / Guard / Day

describe("the fictional sample, checked", () => {
  const r = validateOnboarding(fromSample(), REF());

  it("has no error, and its one warning is the site that is over its quota", () => {
    expect(r.totalErrors, JSON.stringify(r.issues.filter((i) => i.severity === "ERROR"))).toBe(0);
    expect(r.issues.filter((i) => i.severity === "WARNING").map((i) => i.code)).toEqual(["OVER_QUOTA"]);
    expect(r.overQuota).toEqual({ sites: 1, guards: 1 });
  });

  it("counts what would be created, and what would be updated when the company already has it", () => {
    expect(r.sheets.CLIENTS).toMatchObject({ rows: 2, create: 2, update: 0 });
    expect(r.sheets.GUARDS).toMatchObject({ rows: 14, create: 14, update: 0 });
    const again = validateOnboarding(fromSample(), REF({ clients: new Set(["LBP"]), employees: new Set(["EMP-0001", "EMP-0002"]) }));
    expect(again.sheets.CLIENTS).toMatchObject({ create: 1, update: 1 });
    expect(again.sheets.GUARDS).toMatchObject({ create: 12, update: 2 });
    expect(again.issues.filter((i) => i.code === "EXISTING_EMPLOYEE")).toHaveLength(2);
    expect(again.totalErrors).toBe(0);
  });

  it("says that opening balances and period inputs are kept but not posted yet", () => {
    expect(r.issues.filter((i) => i.code === "NOT_POSTED_YET").map((i) => i.sheet).sort()).toEqual(["OPENING_BALANCES", "PERIOD_INPUTS"]);
  });
});

describe("a file that cannot be used", () => {
  it("is refused with the reasons and nothing else is checked", () => {
    const p = fromSample();
    p.fatal = ["This is not a WorkforcePay onboarding workbook."];
    const r = validateOnboarding(p, REF());
    expect(r.issues.map((i) => i.code)).toEqual(["FILE_UNUSABLE"]);
    expect(r.totalErrors).toBe(1);
  });

  it("an empty workbook has nothing to import, and a changed heading row is named", () => {
    const empty = fromSample();
    for (const s of Object.values(empty.sheets)) s.rows = [];
    expect(codes(empty)).toEqual(["ERROR:FILE:NOTHING_TO_IMPORT"]);
    const p = fromSample();
    p.sheets.GUARDS.missingHeadings = ["Staff number"];
    expect(validateOnboarding(p, REF()).issues.find((i) => i.code === "HEADING_MISSING")!.message).toContain('"Staff number"');
  });

  it("stops listing at the cap, keeps counting, and says the list was cut", () => {
    const p = fromSample();
    const blank = Object.fromEntries(Object.keys(p.sheets.GUARDS.rows[0].values).map((k) => [k, ""]));
    p.sheets.GUARDS.rows = Array.from({ length: 700 }, (_, i) => ({ row: i + 2, values: { ...blank, nin: "1" } }));
    const r = validateOnboarding(p, REF());
    expect(r.issues).toHaveLength(MAX_ISSUES);
    expect(r.truncated).toBe(true);
    expect(r.totalErrors).toBeGreaterThan(MAX_ISSUES);
  });
});

describe("single values", () => {
  it("dates: day-first and ISO text, Excel date numbers, and real calendar days only", () => {
    expect(toIsoDate("31/12/2026")).toBe("2026-12-31");
    expect(toIsoDate("2026-02-29")).toBeNull();
    expect(toIsoDate("46023")).toBe("2026-01-01");
    expect(toIsoDate("soon")).toBeNull();
    expect(ageOn("1990-05-14", "2026-05-13")).toBe(35);
    expect(ageOn("1990-05-14", "2026-05-14")).toBe(36);
  });

  it("names the column and the row, and says what is wrong", () => {
    const i = validateOnboarding(edit("GUARDS", 2, { phone: "0803000", gender: "Unknown", dob: "31/02/1990" }), REF()).issues.filter((x) => x.row === 2 && x.sheet === "GUARDS" && x.severity === "ERROR");
    expect(i.map((x) => x.field).sort()).toEqual(["dob", "gender", "phone"]);
    expect(i.find((x) => x.field === "phone")!.column).toBe("Phone");
  });

  it("a number that lost its leading zero says so", () => {
    const m = validateOnboarding(edit("GUARDS", 2, { account_no: "100000001" }), REF()).issues.find((x) => x.field === "account_no")!.message;
    expect(m).toMatch(/exactly 10 digits/);
    expect(m).toMatch(/leading zero/);
  });

  it("never repeats a personal value in a message", () => {
    const p = edit("GUARDS", 2, { account_no: "12345", nin: "999", phone: "0803111", surname: "Q".repeat(80) });
    const text = JSON.stringify(validateOnboarding(p, REF()).issues);
    for (const secret of ["12345", "999", "0803111", "QQQQ"]) expect(text, secret).not.toContain(secret);
  });
});

describe("clients", () => {
  it("a pay day or proration different from the company's is an error, not silently accepted", () => {
    expect(codes(edit("CLIENTS", 2, { pay_day: "25" }))).toContain("ERROR:CLIENTS:PAYDAY_DIFFERS");
    expect(codes(edit("CLIENTS", 2, { proration_method: "30 days" }))).toContain("ERROR:CLIENTS:PRORATION_DIFFERS");
    expect(codes(edit("CLIENTS", 2, { pay_day: "32" }))).toContain("ERROR:CLIENTS:INVALID_VALUE");
    expect(codes(edit("CLIENTS", 2, { pay_frequency: "Weekly" }))).toContain("ERROR:CLIENTS:INVALID_VALUE");
    expect(codes(edit("CLIENTS", 2, { overtime_rule: "Double" }))).toContain("ERROR:CLIENTS:INVALID_VALUE");
  });

  it("a client or contract repeated in the file, a contract that belongs to another client, a contract ending before it starts", () => {
    expect(codes(edit("CLIENTS", 3, { client_code: "lbp" }))).toContain("ERROR:CLIENTS:DUPLICATE");
    expect(codes(edit("CLIENTS", 3, { contract_ref: "LBP-2026-001" }))).toContain("ERROR:CLIENTS:DUPLICATE");
    expect(codes(fromSample(), REF({ contracts: new Map([["LBP-2026-001", "OTHER"]]) }))).toContain("ERROR:CLIENTS:CONTRACT_OWNED");
    expect(codes(edit("CLIENTS", 2, { contract_end: "2025-12-31" }))).toContain("ERROR:CLIENTS:DATE_ORDER");
    expect(codes(edit("CLIENTS", 2, { client_code: "LB P" }))).toContain("ERROR:CLIENTS:CODE_FORMAT");
  });
});

describe("sites and quota", () => {
  it("a site of an unknown client, a site used for two clients, and a repeated site-grade-shift", () => {
    expect(codes(edit("SITES_QUOTA", 2, { client_code: "ZZZ" }))).toContain("ERROR:SITES_QUOTA:UNKNOWN_CLIENT");
    expect(codes(edit("SITES_QUOTA", 3, { client_code: "HEL" }))).toContain("ERROR:SITES_QUOTA:SITE_TWO_CLIENTS");
    const p = fromSample();
    const first = p.sheets.SITES_QUOTA.rows[0].values;
    p.sheets.SITES_QUOTA.rows.push({ row: 99, values: { ...first } });
    expect(codes(p)).toContain("ERROR:SITES_QUOTA:DUPLICATE");
    expect(codes(fromSample(), REF({ sites: new Map([["LBP-HQ", "OTHER"]]) }))).toContain("ERROR:SITES_QUOTA:SITE_OWNED");
  });

  it("a client that is already in the company is accepted without being on the CLIENTS sheet", () => {
    const p = fromSample();
    p.sheets.CLIENTS.rows = p.sheets.CLIENTS.rows.filter((r) => r.values.client_code !== "HEL");
    expect(codes(p)).toContain("ERROR:SITES_QUOTA:UNKNOWN_CLIENT");
    expect(codes(p, REF({ clients: new Set(["HEL"]) })).filter((c) => c.includes("UNKNOWN_CLIENT"))).toEqual([]);
  });

  it("over quota is a warning (never an error) and says how many are placed", () => {
    const w = validateOnboarding(fromSample(), REF()).issues.find((i) => i.code === "OVER_QUOTA")!;
    expect(w.severity).toBe("WARNING");
    expect(w.sheet).toBe("SITES_QUOTA");
    expect(w.message).toMatch(/\d+ guards are placed here but the contract pays for \d+/);
  });
});

describe("salary structures", () => {
  const rowOf = (grade: string, client = "LBP", from = "2026-01-01") => fromSample().sheets.SALARY_STRUCTURE.rows.find((r) => r.values.grade === grade && r.values.client_code === client && r.values.effective_from === from)!.row;

  it("percentages must add up to exactly 100 in the first mode", () => {
    const row = rowOf("Guard");
    expect(codes(edit("SALARY_STRUCTURE", row, { pct_HOUSING: "21" }))).toContain("ERROR:SALARY_STRUCTURE:PERCENT_TOTAL");
    expect(codes(edit("SALARY_STRUCTURE", row, { pct_HOUSING: "19.9999" }))).toContain("ERROR:SALARY_STRUCTURE:PERCENT_TOTAL");
    expect(codes(edit("SALARY_STRUCTURE", row, { pct_HOUSING: "20.00001" }))).toContain("ERROR:SALARY_STRUCTURE:INVALID_VALUE");
    expect(codes(edit("SALARY_STRUCTURE", row, { pct_HOUSING: "120" }))).toContain("ERROR:SALARY_STRUCTURE:INVALID_VALUE");
  });

  it("the first mode needs a gross, and the second mode needs amounts", () => {
    expect(codes(edit("SALARY_STRUCTURE", rowOf("Guard"), { gross_monthly: "" }))).toContain("ERROR:SALARY_STRUCTURE:REQUIRED");
    const second = rowOf("Team Lead", "HEL", "2026-03-01");
    const cleared: Record<string, string> = {};
    for (const k of ["BASIC", "HOUSING", "TRANSPORT", "UTILITY", "MEAL", "UNIFORM", "NIGHT", "OVERTIME", "LEAVE"]) cleared[`amt_${k}`] = "";
    expect(codes(edit("SALARY_STRUCTURE", second, cleared))).toContain("ERROR:SALARY_STRUCTURE:NO_AMOUNTS");
    expect(codes(edit("SALARY_STRUCTURE", second, { gross_monthly: "999999" }))).toContain("WARNING:SALARY_STRUCTURE:GROSS_IGNORED");
  });

  it("two rows for the same client and grade may not overlap, but a later version that starts the day after may", () => {
    expect(codes(edit("SALARY_STRUCTURE", rowOf("Guard", "LBP", "2026-07-01"), { effective_from: "2026-06-30" }))).toContain("ERROR:SALARY_STRUCTURE:OVERLAP");
    expect(codes(fromSample()).filter((c) => c.includes("OVERLAP"))).toEqual([]);
    expect(codes(edit("SALARY_STRUCTURE", rowOf("Guard"), { effective_to: "2026-05-01" }, edit("SALARY_STRUCTURE", rowOf("Guard"), {}))).filter((c) => c.includes("OVERLAP"))).toEqual([]);
  });

  it("the end date may not be before the start", () => {
    expect(codes(edit("SALARY_STRUCTURE", rowOf("Supervisor"), { effective_to: "2025-12-31" }))).toContain("ERROR:SALARY_STRUCTURE:DATE_ORDER");
  });
});

describe("pay components", () => {
  it("are the template's fixed list: a new, renamed, retyped, repeated or missing one is refused; changing a flag is fine", () => {
    expect(codes(edit("PAY_COMPONENTS", 2, { taxable: "No" }))).toEqual(codes(fromSample()));
    expect(codes(edit("PAY_COMPONENTS", 2, { component_name: "Salary" }))).toContain("ERROR:PAY_COMPONENTS:COMPONENT_RENAMED");
    expect(codes(edit("PAY_COMPONENTS", 2, { type: "Deduction" }))).toContain("ERROR:PAY_COMPONENTS:COMPONENT_TYPE");
    expect(codes(edit("PAY_COMPONENTS", 2, { component_code: "BONUS" }))).toContain("ERROR:PAY_COMPONENTS:COMPONENT_UNKNOWN");
    const p = fromSample();
    p.sheets.PAY_COMPONENTS.rows.pop();
    expect(codes(p)).toContain("ERROR:PAY_COMPONENTS:COMPONENT_MISSING");
    expect(codes(edit("PAY_COMPONENTS", 3, { component_code: "BASIC", component_name: "Basic" }))).toContain("ERROR:PAY_COMPONENTS:DUPLICATE");
  });
});

describe("guards", () => {
  it("a repeated staff number, an unknown site, a site of another client and a site/grade with no quota row", () => {
    expect(codes(edit("GUARDS", 3, { staff_no: "EMP-0001" }))).toContain("ERROR:GUARDS:DUPLICATE");
    expect(codes(edit("GUARDS", 2, { site_code: "NOPE" }))).toContain("ERROR:GUARDS:UNKNOWN_SITE");
    expect(codes(edit("GUARDS", 2, { client_code: "HEL" }))).toContain("ERROR:GUARDS:SITE_OTHER_CLIENT");
    expect(codes(edit("GUARDS", 2, { grade: "Driver" }))).toContain("ERROR:GUARDS:NO_QUOTA_ROW");
  });

  it("a grade the company does not have is refused, with a plain reason, and a company with no grades says so", () => {
    expect(validateOnboarding(edit("GUARDS", 2, { grade: "Wizard" }), REF()).issues.find((i) => i.field === "grade")!.message).toContain("not one of the company's job categories");
    expect(validateOnboarding(fromSample(), REF({}, { grades: [] })).issues.some((i) => i.message.includes("no job categories"))).toBe(true);
  });

  it("pay has to come from somewhere: a structure in force on the deployment date, one the company already has, or a gross override", () => {
    // LBP Guard has structures from 2026-01-01: a deployment in 2025 has none in force
    expect(codes(edit("GUARDS", 2, { deployment_date: "2025-12-31", employment_date: "2025-02-03" }))).toContain("ERROR:GUARDS:NO_STRUCTURE");
    expect(codes(edit("GUARDS", 2, { deployment_date: "2025-12-31", employment_date: "2025-02-03" }), REF({ structures: new Set(["LBP|guard"]) })).filter((c) => c.includes("NO_STRUCTURE"))).toEqual([]);
    expect(codes(edit("GUARDS", 2, { deployment_date: "2025-12-31", employment_date: "2025-02-03", gross_override: "150000", override_reason: "Agreed in the offer letter" })).filter((c) => c.includes("NO_STRUCTURE"))).toEqual([]);
  });

  it("dates: employment in the future, deployment before employment, exit before deployment, an age outside 18 to 65", () => {
    expect(codes(edit("GUARDS", 2, { employment_date: "2027-01-01", deployment_date: "2027-01-02" }))).toContain("ERROR:GUARDS:FUTURE_DATE");
    expect(codes(edit("GUARDS", 2, { deployment_date: "2024-01-01" }))).toContain("ERROR:GUARDS:DATE_ORDER");
    expect(codes(edit("GUARDS", 2, { exit_date: "2025-01-01", status: "Exited" }))).toContain("ERROR:GUARDS:DATE_ORDER");
    expect(codes(edit("GUARDS", 2, { dob: "2012-01-01" }))).toContain("ERROR:GUARDS:AGE_RANGE");
    expect(codes(edit("GUARDS", 2, { dob: "1950-01-01" }))).toContain("ERROR:GUARDS:AGE_RANGE");
  });

  it("an exit date and a status that disagree are warnings", () => {
    expect(codes(edit("GUARDS", 2, { status: "Exited" }))).toContain("WARNING:GUARDS:EXIT_DATE_MISSING");
    expect(codes(edit("GUARDS", 2, { exit_date: "2026-11-30" }))).toContain("WARNING:GUARDS:EXIT_DATE_STATUS");
  });

  it("bank details: all three or none, ten digits, a bank we can find a code for; a shared account is a warning", () => {
    expect(codes(edit("GUARDS", 2, { account_name: "" }))).toContain("ERROR:GUARDS:BANK_INCOMPLETE");
    expect(validateOnboarding(edit("GUARDS", 2, { bank_name: "Bank of Nowhere" }), REF()).issues.find((i) => i.field === "bank_name")!.message).toMatch(/no bank payment code/);
    expect(codes(edit("GUARDS", 2, { bank_name: "gtbank plc" })).filter((c) => c.includes("bank"))).toEqual([]); // a name that resolves to a listed bank is accepted
    const acct = fromSample().sheets.GUARDS.rows[0].values.account_no;
    const shared = edit("GUARDS", 3, { account_no: acct });
    const w = validateOnboarding(shared, REF()).issues.find((i) => i.code === "DUPLICATE_ACCOUNT")!;
    expect(w.severity).toBe("WARNING");
    expect(w.message).toContain("row 2");
    expect(codes(fromSample(), REF({ accounts: new Map([[acct, "SOMEONE-ELSE"]]) }))).toContain("WARNING:GUARDS:ACCOUNT_IN_COMPANY");
    expect(codes(fromSample(), REF({ accounts: new Map([[acct, "EMP-0001"]]) })).filter((c) => c.includes("ACCOUNT_IN_COMPANY"))).toEqual([]); // the same person's own account
  });

  it("the same NIN twice is an error: a person cannot be two guards", () => {
    const nin = fromSample().sheets.GUARDS.rows[0].values.nin;
    expect(codes(edit("GUARDS", 3, { nin }))).toContain("ERROR:GUARDS:DUPLICATE_NIN");
    expect(codes(edit("GUARDS", 2, { nin: "123" }))).toContain("ERROR:GUARDS:INVALID_VALUE");
  });

  it("an RSA PIN needs a PFA, and a PFA the company does not list is a warning", () => {
    expect(codes(edit("GUARDS", 2, { rsa_pin: "PEN000000000001", pfa: "" }))).toContain("ERROR:GUARDS:PFA_MISSING");
    expect(codes(edit("GUARDS", 2, { pfa: "Example Pension Managers" }), REF({}, { pfas: ["Another PFA"] }))).toContain("WARNING:GUARDS:PFA_UNKNOWN");
    expect(codes(edit("GUARDS", 2, { pfa: "example pension managers" }), REF({}, { pfas: ["Example Pension Managers"] })).filter((c) => c.includes("PFA_UNKNOWN"))).toEqual([]);
  });

  it("a gross override needs a reason and an amount above zero", () => {
    expect(codes(edit("GUARDS", 2, { gross_override: "170000", override_reason: "" }))).toContain("ERROR:GUARDS:REASON_MISSING");
    expect(codes(edit("GUARDS", 2, { gross_override: "0", override_reason: "x" }))).toContain("ERROR:GUARDS:INVALID_VALUE");
    expect(codes(edit("GUARDS", 2, { gross_override: "170000.555", override_reason: "x" }))).toContain("ERROR:GUARDS:INVALID_VALUE");
  });
});

describe("opening balances and period inputs", () => {
  it("must name a person who is in the file or in the company, once", () => {
    expect(codes(edit("OPENING_BALANCES", 2, { staff_no: "EMP-9999" }))).toContain("ERROR:OPENING_BALANCES:UNKNOWN_STAFF");
    expect(codes(edit("OPENING_BALANCES", 2, { staff_no: "EMP-9999" }), REF({ employees: new Set(["EMP-9999"]) })).filter((c) => c.includes("UNKNOWN_STAFF"))).toEqual([]);
    const twice = fromSample();
    twice.sheets.OPENING_BALANCES.rows.push({ row: 3, values: { ...twice.sheets.OPENING_BALANCES.rows[0].values } });
    expect(codes(twice)).toContain("ERROR:OPENING_BALANCES:DUPLICATE");
    expect(codes(edit("PERIOD_INPUTS", 2, { pay_period: "2026-13" }))).toContain("ERROR:PERIOD_INPUTS:INVALID_VALUE");
    expect(codes(edit("OPENING_BALANCES", 2, { ytd_paye: "-5" }))).toContain("ERROR:OPENING_BALANCES:INVALID_VALUE");
  });
});

describe("reading a real workbook", () => {
  it("reads the filled sample as the validator needs it: rows, text values, dates as YYYY-MM-DD", async () => {
    const parsed = await readOnboardingWorkbook(await buildTemplate({ sample: true }));
    expect(parsed.fatal).toEqual([]);
    expect(parsed.meta).toMatchObject({ templateVersion: TEMPLATE_VERSION, schemaHash: schemaHash(), modules: [] });
    expect(parsed.sheets.CLIENTS.rows).toHaveLength(2);
    expect(parsed.sheets.GUARDS.rows).toHaveLength(14);
    expect(parsed.sheets.GUARDS.rows[0].row).toBe(2);
    const g = parsed.sheets.GUARDS.rows[0].values;
    expect(g.staff_no).toBe("EMP-0001");
    expect(g.dob).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(g.account_no).toMatch(/^\d{10}$/);
    expect(parsed.sheets.GUARDS.missingHeadings).toEqual([]);
    expect(validateOnboarding(parsed, REF()).totalErrors).toBe(0); // the real file, read and checked end to end
  }, 120_000);

  it("a changed heading is reported by name; the calculated columns and formulas are never read as data", async () => {
    const wb = await buildWorkbook({ sample: true });
    wb.getWorksheet("GUARDS")!.getCell("A1").value = "Staff no";
    const parsed = await readOnboardingWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed.sheets.GUARDS.missingHeadings).toEqual(["Staff number"]);
    expect(Object.keys(parsed.sheets.GUARDS.rows[0].values)).not.toContain("row_check");
  }, 120_000);

  it("refuses an old or altered template, a file with no META sheet, a file that is not a workbook, and a file that is too big", async () => {
    const wb = await buildWorkbook({});
    const meta = wb.getWorksheet("META")!;
    for (let r = 1; r <= 5; r++) if (meta.getCell(r, 1).value === "schema_hash") meta.getCell(r, 2).value = "0".repeat(64);
    const old = await readOnboardingWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(old.fatal[0]).toMatch(/current template is/);

    const plain = new ExcelJS.Workbook();
    plain.addWorksheet("GUARDS").addRow(["Staff number"]);
    expect((await readOnboardingWorkbook(Buffer.from(await plain.xlsx.writeBuffer()))).fatal[0]).toMatch(/not a WorkforcePay onboarding workbook/);

    expect((await readOnboardingWorkbook(Buffer.from("name,phone\nA,B")) ).fatal[0]).toMatch(/not an Excel workbook/);
    expect((await readOnboardingWorkbook(Buffer.alloc(0))).fatal[0]).toMatch(/empty/);
    expect((await readOnboardingWorkbook(Buffer.from(await plain.xlsx.writeBuffer()), { maxUnpackedBytes: 100 })).fatal[0]).toMatch(/unpacks to far more data/); // the zip-bomb guard
    expect((await readOnboardingWorkbook(Buffer.alloc(BULK_MAX_BYTES + 1))).fatal[0]).toMatch(/larger than 10 MB/);
  }, 120_000);

  it("reads a sheet of 25,000 guards as a stream, and refuses more than that", async () => {
    const wb = await buildWorkbook({});
    const ws = wb.getWorksheet("GUARDS")!;
    const n = BULK_MAX_ROWS + 1;
    for (let r = 2; r <= n + 1; r++) ws.getCell(r, 1).value = `EMP-${r}`;
    const t0 = Date.now();
    const parsed = await readOnboardingWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed.fatal.join(" ")).toMatch(/more than 25,000 filled rows/);
    expect(parsed.sheets.GUARDS.rows).toHaveLength(BULK_MAX_ROWS);
    expect(Date.now() - t0).toBeLessThan(60_000);
  }, 180_000);
});
