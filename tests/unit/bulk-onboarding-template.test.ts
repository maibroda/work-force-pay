import { describe, expect, it, beforeAll } from "vitest";
import ExcelJS from "exceljs";
import { asKobo, koboFromNaira, koboToNumber, sumKobo } from "@/lib/money-exact";
import { isVisible, LISTS, LIST_KEYS, REMAINDER_COMPONENT, schemaHash, SEED_COMPONENTS, SHEET_ORDER, sheetDefs, TEMPLATE_VERSION, type ComponentSeed } from "@/lib/bulk-onboarding/schema";
import { grossFromAmounts, splitGross } from "@/lib/bulk-onboarding/split";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { buildTemplate, buildWorkbook, CAPACITY } from "@/lib/bulk-onboarding/template";

/**
 * Bulk onboarding, phase 1 (docs/plans/bulk-onboarding.md): the schema definition, the exact split, and the generated template. No database. Invented data only.
 */
const naira = (n: number) => koboFromNaira(n);

describe("the schema definition", () => {
  const defs = sheetDefs();

  it("has the sheets the brief asks for, in order, and the META sheet last", () => {
    expect([...SHEET_ORDER]).toEqual(["READ_ME", "LISTS", "CLIENTS", "SITES_QUOTA", "PAY_COMPONENTS", "SALARY_STRUCTURE", "GUARDS", "OPENING_BALANCES", "PERIOD_INPUTS", "VALIDATION_SUMMARY", "SAMPLE_DATA", "META"]);
    expect(defs.map((d) => d.key)).toEqual(["CLIENTS", "SITES_QUOTA", "PAY_COMPONENTS", "SALARY_STRUCTURE", "GUARDS", "OPENING_BALANCES", "PERIOD_INPUTS"]);
    for (const n of SHEET_ORDER) expect(n.length).toBeLessThanOrEqual(31);
  });

  it("every column has a unique key and label on its sheet, a rule, a database target, and a known list", () => {
    for (const d of defs) {
      expect(new Set(d.fields.map((x) => x.key)).size, `${d.key} keys`).toBe(d.fields.length);
      expect(new Set(d.fields.map((x) => x.label)).size, `${d.key} labels`).toBe(d.fields.length);
      for (const x of d.fields) {
        expect(x.target, `${d.key}.${x.key} target`).not.toBe("");
        if (x.need !== "optional") expect(x.rule, `${d.key}.${x.key} rule`).not.toBe("");
        if (x.type === "list") expect(x.list ?? x.codesFrom, `${d.key}.${x.key} list`).toBeDefined();
        if (x.list) expect(LIST_KEYS).toContain(x.list);
      }
    }
  });

  it("every list has a valid, unique named-range name and at least one value, and the offered sets are the ones the engine supports", () => {
    const names = LIST_KEYS.map((k) => LISTS[k].name);
    expect(new Set(names).size).toBe(names.length);
    for (const k of LIST_KEYS) {
      expect(LISTS[k].name).toMatch(/^L_[A-Z]+$/);
      expect(LISTS[k].values.length).toBeGreaterThan(0);
    }
    expect([...LISTS.payFrequency.values]).toEqual(["Monthly"]); // the engine pays monthly only
    expect([...LISTS.proration.values]).toEqual(["Calendar days", "30 days"]); // 'working days' does not exist in the engine
    expect(LISTS.banks.values.length).toBeGreaterThan(20);
    expect(LISTS.states.values).toHaveLength(37); // 36 states and FCT
  });

  it("carries the guard columns of the brief, with a state of residence (PAYE is due to it) and a mandatory reason for a gross override", () => {
    const g = defs.find((d) => d.key === "GUARDS")!.fields;
    for (const k of ["staff_no", "surname", "first_name", "dob", "phone", "nin", "employment_date", "client_code", "site_code", "grade", "deployment_date", "bank_name", "account_no", "account_name", "pfa", "rsa_pin", "nhf_no", "tin", "nok_name", "guarantor_name", "uniform_size", "gross_override", "override_reason", "payroll_group", "payment_batch", "state_of_residence"])
      expect(g.map((x) => x.key), k).toContain(k);
    expect(g.find((x) => x.key === "override_reason")!.need).toBe("conditional");
    expect(g.find((x) => x.key === "state_of_residence")!.need).toBe("required");
  });

  it("the salary structure has a percentage and an amount column for every earning, in both entry modes", () => {
    const s = defs.find((d) => d.key === "SALARY_STRUCTURE")!.fields.map((x) => x.key);
    for (const c of SEED_COMPONENTS.filter((x) => x.type === "Earning")) {
      expect(s).toContain(`pct_${c.code}`);
      expect(s).toContain(`amt_${c.code}`);
    }
    expect(s).toEqual(expect.arrayContaining(["gross_monthly", "entry_mode", "effective_from", "effective_to", "ot_multiplier", "billing_rate"]));
    expect(SEED_COMPONENTS.map((c) => c.name)).toEqual(["Basic", "Housing", "Transport", "Utility", "Meal", "Uniform", "Night Shift", "Overtime", "Leave Allowance"]);
  });

  it("the schema hash is stable, and changes when a component, the version or a column changes", () => {
    expect(schemaHash()).toBe(schemaHash());
    expect(schemaHash()).toMatch(/^[0-9a-f]{64}$/);
    const extra: ComponentSeed = { code: "MEDICAL", name: "Medical", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 10 };
    expect(schemaHash([...SEED_COMPONENTS, extra])).not.toBe(schemaHash());
    expect(schemaHash(SEED_COMPONENTS.slice(1))).not.toBe(schemaHash());
    expect(TEMPLATE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("splitting a gross (the server's twin of the workbook formula)", () => {
  const A = [
    { code: "BASIC", pct: 40 }, { code: "HOUSING", pct: 20 }, { code: "TRANSPORT", pct: 15 }, { code: "UTILITY", pct: 10 }, { code: "MEAL", pct: 5 }, { code: "LEAVE", pct: 10 },
  ];

  it("splits ₦150,000 exactly and the parts add up to the gross", () => {
    const parts = splitGross(naira(150000), A);
    expect(parts.map((p) => [p.code, koboToNumber(p.amount)])).toEqual([["BASIC", 60000], ["HOUSING", 30000], ["TRANSPORT", 22500], ["UTILITY", 15000], ["MEAL", 7500], ["LEAVE", 15000]]);
    expect(sumKobo(parts.map((p) => p.amount))).toBe(naira(150000));
  });

  it("a rounding difference goes to Basic, so the parts always add up to the gross to the kobo (₦1,000.01 split three ways)", () => {
    const parts = splitGross(asKobo(100001), [{ code: "BASIC", pct: "40" }, { code: "HOUSING", pct: "33.3333" }, { code: "TRANSPORT", pct: "26.6667" }]);
    // housing 33,333.67 -> 33,334; transport 26,666.93 -> 26,667; basic takes what is left of 100,001
    expect(parts.map((p) => [p.code, p.amount])).toEqual([["BASIC", 40000], ["HOUSING", 33334], ["TRANSPORT", 26667]]);
    expect(sumKobo(parts.map((p) => p.amount))).toBe(100001);
    expect(REMAINDER_COMPONENT).toBe("BASIC");
  });

  it("refuses percentages that do not total 100, a repeated component, a missing Basic, and a negative gross", () => {
    expect(() => splitGross(naira(1000), [{ code: "BASIC", pct: 50 }, { code: "HOUSING", pct: 49.9999 }])).toThrow(/total 100/);
    expect(() => splitGross(naira(1000), [{ code: "BASIC", pct: 50 }, { code: "BASIC", pct: 50 }])).toThrow(/twice/);
    expect(() => splitGross(naira(1000), [{ code: "HOUSING", pct: 100 }])).toThrow(/BASIC/);
    expect(() => splitGross(asKobo(-1), [{ code: "BASIC", pct: 100 }])).toThrow(/negative/);
    expect(() => splitGross(naira(1000), [{ code: "BASIC", pct: 100.00001 }])).toThrow();
  });

  it("the second entry mode: the gross is the exact sum of the amounts", () => {
    expect(grossFromAmounts([naira(60000), naira(30000), naira(20000), naira(10000), naira(10000)])).toBe(naira(130000));
    expect(() => grossFromAmounts([asKobo(-5)])).toThrow(/negative/);
  });
});

describe("the generated workbook", () => {
  let wb: ExcelJS.Workbook;
  let reloaded: ExcelJS.Workbook;
  const names = (w: ExcelJS.Workbook) => w.worksheets.map((s) => s.name);
  const header = (ws: ExcelJS.Worksheet, n: number) => String(ws.getCell(1, n).value);

  beforeAll(async () => {
    wb = await buildWorkbook({ generatedAt: new Date("2026-12-08T10:00:00Z") });
    reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load((await buildTemplate({ generatedAt: new Date("2026-12-08T10:00:00Z") })) as unknown as ExcelJS.Buffer);
  }, 120_000);

  it("has the sheets in order after a save and a reload, with META hidden", () => {
    expect(names(wb)).toEqual([...SHEET_ORDER]);
    expect(names(reloaded)).toEqual([...SHEET_ORDER]);
    expect(reloaded.getWorksheet("META")!.state).toBe("hidden");
    for (const n of SHEET_ORDER.filter((x) => x !== "META")) expect(reloaded.getWorksheet(n)!.state, n).toBe("visible");
  });

  it("META carries the template version, the schema hash, the date, the modules and the components", () => {
    const meta = reloaded.getWorksheet("META")!;
    const kv = Object.fromEntries([1, 2, 3, 4, 5].map((r) => [String(meta.getCell(r, 1).value), String(meta.getCell(r, 2).value ?? "")]));
    expect(kv.template_version).toBe(TEMPLATE_VERSION);
    expect(kv.schema_hash).toBe(schemaHash());
    expect(kv.generated_at).toBe("2026-12-08T10:00:00.000Z");
    expect(kv.modules).toBe("");
    expect(kv.components).toBe(SEED_COMPONENTS.map((c) => c.code).join(","));
  });

  it("every heading is the schema's label, in the schema's order, and the required ones carry a note", () => {
    for (const d of sheetDefs()) {
      const ws = reloaded.getWorksheet(d.key)!;
      d.fields.forEach((x, i) => expect(header(ws, i + 1), `${d.key} col ${i + 1}`).toBe(x.label));
      const req = d.fields.findIndex((x) => x.need === "required");
      expect(ws.getCell(1, req + 1).note, `${d.key} note`).toBeTruthy();
      expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
      expect(ws.autoFilter).toBeTruthy();
    }
  });

  it("makes a named range of every list, and for the codes typed on CLIENTS and SITES_QUOTA", () => {
    const defined = new Set((wb.definedNames.model as Array<{ name: string }>).map((n) => n.name));
    for (const k of LIST_KEYS) expect(defined.has(LISTS[k].name), LISTS[k].name).toBe(true);
    expect(defined.has("L_CLIENT_CODES")).toBe(true);
    expect(defined.has("L_SITE_CODES")).toBe(true);
    const lists = reloaded.getWorksheet("LISTS")!;
    expect(String(lists.getCell(1, 1).value)).toBe("Bank");
    expect(String(lists.getCell(1, 2).value)).toBe("CBN code");
    expect(String(lists.getCell(2, 2).value)).toMatch(/^\d{3}$/);
  });

  it("puts a drop-down, an input message and an error alert on the constrained columns", () => {
    const g = sheetDefs().find((d) => d.key === "GUARDS")!;
    const ws = reloaded.getWorksheet("GUARDS")!;
    // a reload expands each range into one entry per cell, so read the validation of the first data row
    const dv = (key: string) => ws.getCell(2, g.fields.findIndex((x) => x.key === key) + 1).dataValidation;
    const last = (key: string) => ws.getCell(CAPACITY.GUARDS.rows + 1, g.fields.findIndex((x) => x.key === key) + 1).dataValidation;
    expect(last("bank_name")).toMatchObject({ type: "list", formulae: ["L_BANKS"] }); // the rule reaches the last row of the capacity
    expect(dv("bank_name")).toMatchObject({ type: "list", formulae: ["L_BANKS"], showErrorMessage: true, showInputMessage: true, errorStyle: "stop" });
    expect(dv("gender")).toMatchObject({ type: "list", formulae: ["L_GENDER"] });
    expect(dv("client_code")).toMatchObject({ type: "list", formulae: ["L_CLIENT_CODES"] });
    expect(dv("account_no")).toMatchObject({ type: "custom" });
    expect(String(dv("account_no")!.formulae![0])).toContain("LEN(");
    expect(dv("dob")).toMatchObject({ type: "date" });
    expect(dv("gross_override")).toMatchObject({ type: "decimal", operator: "greaterThanOrEqual" });
    expect(String(dv("bank_name")!.prompt)).toBeTruthy();
    expect(String(dv("bank_name")!.error)).toMatch(/list/i);
  });

  it("protects every sheet WITHOUT a password and leaves the input columns unlocked and the formula cells locked", () => {
    for (const ws of reloaded.worksheets) {
      const p = (ws as unknown as { sheetProtection?: Record<string, unknown> }).sheetProtection as Record<string, unknown>;
      expect(p?.sheet, ws.name).toBe(true);
      for (const hash of ["hashValue", "saltValue", "algorithmName", "password"]) expect(p[hash], `${ws.name} ${hash}`).toBeUndefined();
    }
    const guards = reloaded.getWorksheet("GUARDS")!;
    expect(guards.getColumn(1).style.protection).toMatchObject({ locked: false }); // staff number: input
    expect(guards.getCell(1, 1).protection?.locked ?? true).toBe(true); // heading (locked is the default, so it may not be written)
    const rc = sheetDefs().find((d) => d.key === "GUARDS")!.fields.length + 1;
    expect(guards.getCell(2, rc).protection?.locked ?? true).toBe(true); // row check
  });

  it("uses only plain functions: no dynamic arrays, LET or XLOOKUP", () => {
    const allowed = new Set(["IF", "AND", "OR", "NOT", "COUNTA", "COUNTIF", "COUNTIFS", "SUM", "ROUND", "N", "LEN", "LEFT", "MID", "FIND", "VALUE", "ISNUMBER", "IFERROR", "MATCH", "MIN", "HYPERLINK", "INDEX", "SUMIFS"]);
    const banned = ["XLOOKUP", "LET(", "FILTER(", "UNIQUE(", "SORT(", "SEQUENCE(", "LAMBDA(", "TEXTJOIN(", "XMATCH("];
    let formulas = 0;
    for (const ws of wb.worksheets) {
      ws.eachRow({ includeEmpty: false }, (row) =>
        row.eachCell({ includeEmpty: false }, (cell) => {
          const v = cell.value as ExcelJS.CellFormulaValue | null;
          if (!v || typeof v !== "object" || !("formula" in v)) return;
          formulas++;
          const f = String(v.formula).replace(/"[^"]*"/g, '""'); // look at the formula itself, not at the text between quotes (a link anchor uses #)
          expect(f.includes("#") || f.includes("@"), `${ws.name}!${cell.address} uses a spill or implicit-intersection operator`).toBe(false);
          for (const b of banned) expect(f.includes(b), `${ws.name}!${cell.address} uses ${b}`).toBe(false);
          for (const m of f.matchAll(/([A-Z][A-Z0-9.]*)\(/g)) expect(allowed.has(m[1]), `${ws.name}!${cell.address} uses ${m[1]}`).toBe(true);
        }),
      );
    }
    expect(formulas).toBeGreaterThan(5000);
  });

  it("has a row check on each data sheet that names the missing column, a quota balance, and the live split of the salary structure", () => {
    const f = (sheet: string, col: number, row = 2) => String((wb.getWorksheet(sheet)!.getCell(row, col).value as ExcelJS.CellFormulaValue).formula);
    const guards = sheetDefs().find((d) => d.key === "GUARDS")!;
    const check = f("GUARDS", guards.fields.length + 1);
    expect(check).toContain("Missing: Staff number");
    expect(check).toContain("Missing: Override reason");
    expect(check).toContain("account number must be 10 digits");
    const sites = sheetDefs().find((d) => d.key === "SITES_QUOTA")!;
    expect(f("SITES_QUOTA", sites.fields.length + 1)).toContain("COUNTIFS(GUARDS!");
    expect(f("SITES_QUOTA", sites.fields.length + 2)).toContain("-");
    const sal = sheetDefs().find((d) => d.key === "SALARY_STRUCTURE")!;
    const calcBasic = f("SALARY_STRUCTURE", sal.fields.length + 1);
    expect(calcBasic).toContain("ROUND(");
    expect(calcBasic).toContain("SUM("); // Basic takes the rounding difference: gross minus the others
    expect(f("SALARY_STRUCTURE", sal.fields.length + sal.fields.filter((x) => x.key.startsWith("pct_")).length + 4)).toContain("percentages");
  });

  it("the summary counts rows, points to the first row to fix, and says READY TO UPLOAD or FIX ERRORS", () => {
    const ws = reloaded.getWorksheet("VALIDATION_SUMMARY")!;
    const text = JSON.stringify(ws.getSheetValues());
    expect(text).toContain("READY TO UPLOAD");
    expect(text).toContain("FIX ERRORS");
    expect(text).toContain("HYPERLINK");
    expect(text).toContain("Sites over quota");
  });

  it("READ_ME gives the version, the colour legend and the fill order; SAMPLE_DATA guides every column", () => {
    const readme = JSON.stringify(reloaded.getWorksheet("READ_ME")!.getSheetValues());
    expect(readme).toContain(TEMPLATE_VERSION);
    for (const w of ["Colour legend", "Required", "Conditional", "Optional", "Calculated", "Do not", "CLIENTS, SITES_QUOTA, SALARY_STRUCTURE, GUARDS"]) expect(readme, w).toContain(w);
    const guide = reloaded.getWorksheet("SAMPLE_DATA")!;
    expect(guide.rowCount).toBeGreaterThan(sheetDefs().reduce((n, d) => n + d.fields.length, 0));
  });

  it("seeds PAY_COMPONENTS with the brief's nine components and locks their code and name", () => {
    const ws = reloaded.getWorksheet("PAY_COMPONENTS")!;
    expect(SEED_COMPONENTS.map((_, i) => String(ws.getCell(i + 2, 2).value))).toEqual(["Basic", "Housing", "Transport", "Utility", "Meal", "Uniform", "Night Shift", "Overtime", "Leave Allowance"]);
    expect(ws.getCell(2, 1).protection?.locked ?? true).toBe(true);
    expect(ws.getCell(2, 5).protection).toMatchObject({ locked: false }); // the taxable flag may be changed
  });
});

describe("module variants", () => {
  it("hide the HR and billing columns by default and show them when the module is on, without changing a heading", async () => {
    const payrollOnly = await buildWorkbook({});
    const withBoth = await buildWorkbook({ modules: ["hr", "billing"] });
    const hrOnly = await buildWorkbook({ modules: ["hr"] });
    for (const d of sheetDefs()) {
      d.fields.forEach((x, i) => {
        const col = (w: ExcelJS.Workbook) => w.getWorksheet(d.key)!.getColumn(i + 1).hidden === true;
        expect(col(payrollOnly), `${d.key}.${x.key} payroll only`).toBe(!isVisible(x, []));
        expect(col(withBoth), `${d.key}.${x.key} both`).toBe(false);
        expect(col(hrOnly), `${d.key}.${x.key} hr only`).toBe(!isVisible(x, ["hr"]));
        expect(String(payrollOnly.getWorksheet(d.key)!.getCell(1, i + 1).value)).toBe(x.label);
      });
    }
    const hidden = sheetDefs().flatMap((d) => d.fields.filter((x) => x.module));
    expect(hidden.some((x) => x.module === "hr")).toBe(true);
    expect(hidden.some((x) => x.module === "billing")).toBe(true);
    expect(JSON.stringify(withBoth.getWorksheet("META")!.getSheetValues())).toContain("hr,billing");
  }, 120_000);
});

describe("the fictional sample (two clients)", () => {
  const spots = SAMPLE.SITES_QUOTA;
  const key = (r: Record<string, string | number>) => `${r.client_code}|${r.site_code}|${r.grade}|${r.shift}`;

  it("has two clients with different salary structures, and a later version rather than an overwrite", () => {
    expect(SAMPLE.CLIENTS.map((c) => c.client_code)).toEqual(["LBP", "HEL"]);
    const lbp = SAMPLE.SALARY_STRUCTURE.filter((s) => s.client_code === "LBP" && s.grade === "Guard");
    expect(lbp).toHaveLength(2);
    expect(lbp[0].effective_to).toBe("2026-06-30");
    expect(lbp[1].effective_from).toBe("2026-07-01");
    expect(lbp[1].gross_monthly).toBeGreaterThan(lbp[0].gross_monthly as number);
    const hel = SAMPLE.SALARY_STRUCTURE.find((s) => s.client_code === "HEL" && s.grade === "Guard")!;
    expect(hel.gross_monthly).not.toBe(lbp[0].gross_monthly);
  });

  it("every first-mode structure splits exactly to its gross, and the second-mode one sums to its gross", () => {
    for (const s of SAMPLE.SALARY_STRUCTURE) {
      if (s.entry_mode === "Gross and % split") {
        const parts = SEED_COMPONENTS.filter((c) => c.type === "Earning").map((c) => ({ code: c.code, pct: Number(s[`pct_${c.code}`] ?? 0) }));
        const out = splitGross(naira(Number(s.gross_monthly)), parts);
        expect(sumKobo(out.map((p) => p.amount)), `${s.client_code} ${s.grade}`).toBe(naira(Number(s.gross_monthly)));
      } else {
        const amounts = SEED_COMPONENTS.map((c) => naira(Number(s[`amt_${c.code}`] ?? 0)));
        expect(grossFromAmounts(amounts)).toBe(naira(130000));
      }
    }
  });

  it("every guard points to a real client, site, grade and shift, has a unique staff number, and a 10-digit account number", () => {
    const sites = new Set(spots.map(key));
    const numbers = new Set<string>();
    for (const g of SAMPLE.GUARDS) {
      expect(sites.has(`${g.client_code}|${g.site_code}|${g.grade}|${g.shift}`), String(g.staff_no)).toBe(true);
      expect(numbers.has(String(g.staff_no))).toBe(false);
      numbers.add(String(g.staff_no));
      expect(String(g.account_no)).toMatch(/^\d{10}$/);
      expect(String(g.phone)).toMatch(/^0\d{10}$/);
      expect(String(g.nin)).toMatch(/^\d{11}$/);
      expect(SAMPLE.CLIENTS.some((c) => c.client_code === g.client_code)).toBe(true);
    }
    expect(SAMPLE.GUARDS).toHaveLength(14);
  });

  it("shows one site over quota (a warning) and the rest within it", () => {
    const filled = new Map<string, number>();
    for (const g of SAMPLE.GUARDS) filled.set(`${g.client_code}|${g.site_code}|${g.grade}|${g.shift}`, (filled.get(`${g.client_code}|${g.site_code}|${g.grade}|${g.shift}`) ?? 0) + 1);
    const over = spots.filter((s) => (filled.get(key(s)) ?? 0) > Number(s.quota));
    expect(over.map(key)).toEqual(["LBP|LBP-IKJ|Guard|Day"]);
    expect(filled.get("LBP|LBP-IKJ|Guard|Day")! - Number(over[0].quota)).toBe(1);
  });

  it("a gross override always has a reason", () => {
    for (const g of SAMPLE.GUARDS) if (g.gross_override !== "") expect(String(g.override_reason).length).toBeGreaterThan(2);
  });

  it("is written into the workbook, in the right sheets and cells", async () => {
    const wb = await buildWorkbook({ sample: true });
    const clients = wb.getWorksheet("CLIENTS")!;
    expect(String(clients.getCell(2, 1).value)).toBe("LBP");
    expect(String(clients.getCell(3, 1).value)).toBe("HEL");
    expect(clients.getCell(4, 1).value).toBeNull();
    const guards = wb.getWorksheet("GUARDS")!;
    expect(String(guards.getCell(15, 1).value)).toBe("EMP-0014");
    expect(guards.getCell(16, 1).value).toBeNull();
    const dob = sheetDefs().find((d) => d.key === "GUARDS")!.fields.findIndex((x) => x.key === "dob") + 1;
    expect(guards.getCell(2, dob).value).toBeInstanceOf(Date);
    const lists = JSON.stringify(wb.getWorksheet("LISTS")!.getSheetValues());
    expect(lists).toContain("Group B"); // the sample's payroll groups are on the list, so the drop-down accepts them
  }, 120_000);
});
