/**
 * Bulk onboarding workbook: the TEMPLATE GENERATOR (docs/plans/bulk-onboarding.md, phase 1). Everything is read from schema.ts, so the template, the validator and the importer cannot drift apart.
 * Reads and writes nothing in the database. The formulas are a convenience for the person filling the sheet in: the server recomputes everything and is the source of truth.
 * Only plain functions are used (IF, INDEX, MATCH, SUMIFS, COUNTIFS, IFERROR, SUM, ROUND, COUNTA and the like): no dynamic arrays, LET or XLOOKUP, so it also works in LibreOffice and Google Sheets.
 */
import ExcelJS from "exceljs";
import { DEFAULT_BANKS } from "../bank-codes";
import {
  isVisible, LISTS, LIST_KEYS, REMAINDER_COMPONENT, schemaHash, SEED_COMPONENTS, SHEET_ORDER, sheetDefs, TEMPLATE_VERSION,
  type ComponentSeed, type FieldDef, type ListKey, type ModuleKey, type SheetDef, type SheetKey,
} from "./schema";
import { SAMPLE, SAMPLE_LISTS } from "./sample";

export interface TemplateOptions {
  /** Switched-on modules. Payroll only (none) is the default; the other columns are hidden, not removed, so the headers never change. */
  modules?: readonly ModuleKey[];
  /** The company's own lists, for a template made for one company. Defaults are in schema.ts. */
  grades?: readonly string[];
  payrollGroups?: readonly string[];
  paymentBatches?: readonly string[];
  shiftPatterns?: readonly string[];
  /** Fill the sheets with the fictional example (two clients). */
  sample?: boolean;
  generatedAt?: Date;
}

/** How many rows a column's drop-downs and rules reach, and how many rows carry formulas. */
export const CAPACITY: Record<SheetKey, { rows: number; formulaRows: number }> = {
  CLIENTS: { rows: 500, formulaRows: 500 },
  SITES_QUOTA: { rows: 3000, formulaRows: 1000 },
  PAY_COMPONENTS: { rows: 40, formulaRows: 0 },
  SALARY_STRUCTURE: { rows: 1500, formulaRows: 500 },
  GUARDS: { rows: 30000, formulaRows: 5000 },
  OPENING_BALANCES: { rows: 30000, formulaRows: 5000 },
  PERIOD_INPUTS: { rows: 30000, formulaRows: 5000 },
};

const COLOURS = { required: "FF1F3864", conditional: "FFBF8F00", optional: "FF595959", calc: "FFD9D9D9", input: "FFFFFBE6", calcCell: "FFF2F2F2", bad: "FFFFC7CE", badText: "FF9C0006", good: "FFC6EFCE", goodText: "FF006100" };
const MODE_AMOUNTS = "Component amounts";

const colLetter = (n: number): string => {
  let s = "";
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
};

interface Layout {
  def: SheetDef;
  /** Column number of each input field. */
  col: Map<string, number>;
  /** Column number of each calculated column. */
  calc: Map<string, number>;
  lastInput: number;
  last: number;
}

function layoutOf(def: SheetDef, components: readonly ComponentSeed[]): Layout {
  const col = new Map<string, number>();
  def.fields.forEach((x, i) => col.set(x.key, i + 1));
  const lastInput = def.fields.length;
  const calc = new Map<string, number>();
  let n = lastInput;
  const add = (k: string) => calc.set(k, ++n);
  if (def.key === "SITES_QUOTA") {
    add("filled");
    add("balance");
  }
  if (def.key === "SALARY_STRUCTURE") {
    for (const c of components.filter((x) => x.type === "Earning")) add(`calc_${c.code}`);
    add("calc_gross");
    add("pct_total");
    add("split_ok");
  }
  if (def.key !== "PAY_COMPONENTS") add("row_check");
  return { def, col, calc, lastInput, last: n };
}

const rangeOf = (sheet: string, letter: string, rows: number) => `${sheet}!$${letter}$2:$${letter}$${rows + 1}`;

// ───────────────────────────── row checks (the live "what is wrong on this row" column) ─────────────────────────────

interface Check {
  /** An Excel condition that is TRUE when the row has this problem. */
  when: string;
  message: string;
}

function rowCheckFormula(L: Layout, row: number, extra: Check[]): string {
  const at = (key: string) => `${colLetter(L.col.get(key) as number)}${row}`;
  const checks: Check[] = [
    ...L.def.fields.filter((x) => x.need === "required").map((x) => ({ when: `${at(x.key)}=""`, message: `Missing: ${x.label}` })),
    ...extra,
  ];
  let chain = `"OK"`;
  for (const c of [...checks].reverse()) chain = `IF(${c.when},"${c.message.replace(/"/g, "'")}",${chain})`;
  return `IF(COUNTA($A${row}:$${colLetter(L.lastInput)}${row})=0,"",${chain})`;
}

function extraChecks(L: Layout, row: number, layouts: Record<SheetKey, Layout>): Check[] {
  const c = (key: string) => `${colLetter(L.col.get(key) as number)}${row}`;
  switch (L.def.key) {
    case "CLIENTS":
      return [{ when: `AND(${c("contract_end")}<>"",${c("contract_end")}<${c("contract_start")})`, message: "Check: contract end is before its start" }];
    case "SITES_QUOTA":
      return [{ when: `AND(${c("quota")}<>"",OR(NOT(ISNUMBER(${c("quota")})),${c("quota")}<0))`, message: "Check: headcount must be a number, 0 or more" }];
    case "SALARY_STRUCTURE": {
      const t = colLetter(L.calc.get("pct_total") as number);
      const g = colLetter(L.calc.get("calc_gross") as number);
      const mode = c("entry_mode");
      return [
        { when: `AND(${mode}<>"${MODE_AMOUNTS}",N(${c("gross_monthly")})<=0)`, message: "Missing: Gross monthly (needed in the first mode)" },
        { when: `AND(${mode}<>"${MODE_AMOUNTS}",ROUND(${t}${row},4)<>100)`, message: "Check: the percentages must total 100" },
        { when: `AND(${mode}="${MODE_AMOUNTS}",${g}${row}<=0)`, message: "Missing: component amounts (the gross is their sum)" },
        { when: `AND(${c("effective_to")}<>"",${c("effective_to")}<${c("effective_from")})`, message: "Check: effective to is before effective from" },
      ];
    }
    case "GUARDS": {
      const bank = [c("bank_name"), c("account_no"), c("account_name")];
      return [
        { when: `AND(COUNTA(${bank[0]},${bank[1]},${bank[2]})>0,COUNTA(${bank[0]},${bank[1]},${bank[2]})<3)`, message: "Missing: bank name, account number and account name go together" },
        { when: `AND(${c("account_no")}<>"",LEN(${c("account_no")})<>10)`, message: "Check: account number must be 10 digits" },
        { when: `AND(${c("rsa_pin")}<>"",${c("pfa")}="")`, message: "Missing: PFA name (an RSA PIN is filled)" },
        { when: `AND(${c("gross_override")}<>"",${c("override_reason")}="")`, message: "Missing: Override reason (a gross override is filled)" },
        { when: `AND(${c("gross_override")}<>"",${c("override_valid_to")}="")`, message: "Missing: Override valid to (a gross override is filled)" },
        { when: `AND(${c("nin")}<>"",LEN(${c("nin")})<>11)`, message: "Check: NIN must be 11 digits" },
        { when: `AND(${c("phone")}<>"",LEN(${c("phone")})<>11,LEN(${c("phone")})<>14)`, message: "Check: phone must be 11 digits, or +234 and 10 digits" },
        { when: `AND(${c("deployment_date")}<>"",${c("employment_date")}<>"",${c("deployment_date")}<${c("employment_date")})`, message: "Check: deployment is before employment" },
      ];
    }
    case "OPENING_BALANCES":
      return [{ when: `AND(${c("last_month")}<>"",LEN(${c("last_month")})<>7)`, message: "Check: last month must look like 2026-06" }];
    case "PERIOD_INPUTS":
      return [{ when: `AND(${c("pay_period")}<>"",LEN(${c("pay_period")})<>7)`, message: "Check: pay period must look like 2026-07" }];
    default:
      void layouts;
      return [];
  }
}

// ───────────────────────────── helpers ─────────────────────────────

const isoToDate = (s: string): Date => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

const numFmtOf = (t: FieldDef["type"]): string => {
  switch (t) {
    case "money": return "#,##0.00";
    case "percent": return "0.####";
    case "decimal": return "0.##";
    case "integer": return "0";
    case "date": return "dd/mm/yyyy";
    default: return "@";
  }
};

function validationOf(field: FieldDef, letter: string, rows: number, listName?: string): ExcelJS.DataValidation | null {
  const first = `${letter}2`;
  const title = field.label.slice(0, 32);
  const base = { allowBlank: true, showInputMessage: true, showErrorMessage: true, errorStyle: "stop" as const, promptTitle: title, prompt: (field.rule || field.label).slice(0, 250), errorTitle: title };
  void rows;
  switch (field.type) {
    case "list":
      return { ...base, type: "list", formulae: [listName ?? ""], error: "Choose a value from the list." };
    case "integer":
      return { ...base, type: "whole", operator: "greaterThanOrEqual", formulae: [0], error: "Enter a whole number, 0 or more." };
    case "money":
    case "decimal":
      return { ...base, type: "decimal", operator: "greaterThanOrEqual", formulae: [0], error: "Enter a number, 0 or more." };
    case "percent":
      return { ...base, type: "decimal", operator: "between", formulae: [0, 100], error: "Enter a percentage between 0 and 100." };
    case "date":
      return { ...base, type: "date", operator: "greaterThan", formulae: [new Date(Date.UTC(1900, 0, 1))], error: "Enter a date, for example 31/12/2026." };
    case "nuban":
      return { ...base, type: "custom", formulae: [`AND(LEN(${first})=10,ISNUMBER(VALUE(${first})))`], error: "A NUBAN is exactly 10 digits." };
    case "digits":
      return { ...base, type: "custom", formulae: [`AND(LEN(${first})=${field.maxLength ?? 11},ISNUMBER(VALUE(${first})))`], error: `Enter exactly ${field.maxLength ?? 11} digits.` };
    case "phone":
      return { ...base, type: "custom", formulae: [`OR(AND(LEN(${first})=11,LEFT(${first},1)="0"),AND(LEN(${first})=14,LEFT(${first},4)="+234"))`], error: "11 digits starting 0, or +234 and 10 digits." };
    case "email":
      return { ...base, type: "custom", formulae: [`AND(ISNUMBER(FIND("@",${first})),ISNUMBER(FIND(".",${first})))`], error: "Enter an email address." };
    case "month":
      return { ...base, type: "custom", formulae: [`AND(LEN(${first})=7,MID(${first},5,1)="-")`], error: "Enter year and month, for example 2026-07." };
    case "text":
      return field.maxLength ? { ...base, type: "textLength", operator: "lessThanOrEqual", formulae: [field.maxLength], error: `At most ${field.maxLength} characters.` } : null;
    default:
      return null;
  }
}

const solid = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb }, bgColor: { argb } });
// a conditional format needs only the background colour; exceljs types it as a full fill
const cfFill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", bgColor: { argb } } as ExcelJS.Fill);

// ───────────────────────────── the workbook ─────────────────────────────

export async function buildWorkbook(opts: TemplateOptions = {}): Promise<ExcelJS.Workbook> {
  const modules = opts.modules ?? [];
  const components = SEED_COMPONENTS;
  const defs = sheetDefs(components);
  const layouts = Object.fromEntries(defs.map((d) => [d.key, layoutOf(d, components)])) as Record<SheetKey, Layout>;
  const lists: Record<ListKey, string[]> = Object.fromEntries(LIST_KEYS.map((k) => [k, [...LISTS[k].values]])) as Record<ListKey, string[]>;
  if (opts.grades?.length) lists.grades = [...opts.grades];
  if (opts.shiftPatterns?.length) lists.shiftPatterns = [...opts.shiftPatterns];
  const groups = opts.payrollGroups?.length ? opts.payrollGroups : opts.sample ? SAMPLE_LISTS.payrollGroups : null;
  const batches = opts.paymentBatches?.length ? opts.paymentBatches : opts.sample ? SAMPLE_LISTS.paymentBatches : null;
  if (groups) lists.payrollGroups = [...groups];
  if (batches) lists.paymentBatches = [...batches];

  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  wb.created = opts.generatedAt ?? new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const sheets = new Map<string, ExcelJS.Worksheet>();
  for (const name of SHEET_ORDER) sheets.set(name, wb.addWorksheet(name, { properties: { tabColor: { argb: name === "META" ? "FF000000" : name.endsWith("S") ? "FF1F3864" : "FF7F7F7F" } } }));
  const sheet = (n: string) => sheets.get(n) as ExcelJS.Worksheet;

  // LISTS: one column per list, each a named range
  const listsWs = sheet("LISTS");
  let lc = 0;
  const listRange = new Map<ListKey, string>();
  for (const k of LIST_KEYS) {
    const def = LISTS[k];
    const values = lists[k];
    lc++;
    const L = colLetter(lc);
    listsWs.getCell(1, lc).value = def.title;
    values.forEach((v, i) => (listsWs.getCell(i + 2, lc).value = v));
    listsWs.getColumn(lc).width = Math.min(34, Math.max(14, def.title.length + 2, ...values.map((v) => v.length + 2)));
    const ref = `LISTS!$${L}$2:$${L}$${Math.max(2, values.length + 1)}`;
    wb.definedNames.add(ref, def.name);
    listRange.set(k, def.name);
    if (k === "banks") {
      lc++;
      listsWs.getCell(1, lc).value = "CBN code";
      DEFAULT_BANKS.forEach((b, i) => (listsWs.getCell(i + 2, lc).value = b.code));
      listsWs.getCell(1, lc).font = { bold: true };
    }
  }
  listsWs.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  listsWs.getRow(1).eachCell((c) => (c.fill = solid(COLOURS.required)));
  listsWs.views = [{ state: "frozen", ySplit: 1 }];

  // names for the codes typed on the CLIENTS and SITES_QUOTA sheets
  const clientCol = colLetter(layouts.CLIENTS.col.get("client_code") as number);
  const siteCol = colLetter(layouts.SITES_QUOTA.col.get("site_code") as number);
  wb.definedNames.add(rangeOf("CLIENTS", clientCol, CAPACITY.CLIENTS.rows), "L_CLIENT_CODES");
  wb.definedNames.add(rangeOf("SITES_QUOTA", siteCol, CAPACITY.SITES_QUOTA.rows), "L_SITE_CODES");

  // data sheets
  for (const def of defs) {
    const ws = sheet(def.key);
    const L = layouts[def.key];
    const cap = CAPACITY[def.key];
    const hasCalcCols = L.last > L.lastInput;

    // columns: input columns are unlocked and tinted, calculated ones are locked and grey
    def.fields.forEach((field, i) => {
      const n = i + 1;
      const col = ws.getColumn(n);
      col.width = field.width ?? Math.max(12, Math.min(26, field.label.length + 3));
      col.style = { numFmt: numFmtOf(field.type), protection: { locked: false }, fill: solid(COLOURS.input), alignment: { vertical: "top" } };
      col.hidden = !isVisible(field, modules);
      const head = ws.getCell(1, n);
      head.value = field.label;
      head.fill = solid(COLOURS[field.need]);
      head.font = { bold: true, color: { argb: "FFFFFFFF" } };
      head.alignment = { wrapText: true, vertical: "middle" };
      head.protection = { locked: true };
      head.note = { texts: [{ text: `${field.need.toUpperCase()}. ${field.rule}\nGoes to: ${field.target}` }] };
      const listName = field.list ? LISTS[field.list].name : field.codesFrom === "clients" ? "L_CLIENT_CODES" : field.codesFrom === "sites" ? "L_SITE_CODES" : undefined;
      const dv = field.type === "list" || field.codesFrom ? validationOf({ ...field, type: "list" }, colLetter(n), cap.rows, listName) : validationOf(field, colLetter(n), cap.rows);
      if (dv) (ws as unknown as { dataValidations: { model: Record<string, ExcelJS.DataValidation> } }).dataValidations.model[`${colLetter(n)}2:${colLetter(n)}${cap.rows + 1}`] = dv;
    });
    // calculated columns
    const calcHeads: Record<string, string> = { filled: "Filled (guards on the GUARDS sheet)", balance: "Balance (negative = over quota)", calc_gross: "Gross (calculated)", pct_total: "Percentages total", split_ok: "Split OK?", row_check: "Row check" };
    for (const [key, n] of L.calc) {
      const label = key.startsWith("calc_") && key !== "calc_gross" ? `${(components.find((c) => c.code === key.slice(5)) as ComponentSeed).name} (calculated)` : calcHeads[key];
      const head = ws.getCell(1, n);
      head.value = label;
      head.fill = solid(COLOURS.calc);
      head.font = { bold: true, color: { argb: "FF000000" } };
      head.alignment = { wrapText: true, vertical: "middle" };
      ws.getColumn(n).width = key === "row_check" ? 44 : 16;
      ws.getColumn(n).numFmt = key === "filled" || key === "balance" ? "0" : key === "pct_total" ? "0.####" : key === "split_ok" ? "@" : key === "row_check" ? "@" : "#,##0.00";
    }
    ws.getRow(1).height = 48;
    ws.views = [{ state: "frozen", ySplit: 1, xSplit: def.key === "PAY_COMPONENTS" ? 0 : 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: L.last } };

    // formulas
    const at = (key: string, r: number) => `${colLetter((L.col.get(key) ?? L.calc.get(key)) as number)}${r}`;
    for (let r = 2; r <= cap.formulaRows + 1 && hasCalcCols; r++) {
      const put = (key: string, formula: string) => {
        const cell = ws.getCell(r, L.calc.get(key) as number);
        cell.value = { formula };
        cell.fill = solid(COLOURS.calcCell);
        cell.protection = { locked: true };
      };
      if (def.key === "SITES_QUOTA") {
        const G = layouts.GUARDS;
        const gr = CAPACITY.GUARDS.rows;
        const g = (k: string) => rangeOf("GUARDS", colLetter(G.col.get(k) as number), gr);
        const base = `${g("client_code")},$${colLetter(L.col.get("client_code") as number)}${r},${g("site_code")},$${colLetter(L.col.get("site_code") as number)}${r},${g("grade")},$${colLetter(L.col.get("grade") as number)}${r},${g("status")},"<>Exited"`;
        const shift = at("shift", r);
        put("filled", `IF(${at("site_code", r)}="","",IF(${shift}="",COUNTIFS(${base}),COUNTIFS(${base},${g("shift")},${shift})))`);
        put("balance", `IF(${at("site_code", r)}="","",N(${at("quota", r)})-${at("filled", r)})`);
      }
      if (def.key === "SALARY_STRUCTURE") {
        const earn = components.filter((c) => c.type === "Earning");
        const mode = at("entry_mode", r);
        const gross = at("gross_monthly", r);
        const others = earn.filter((c) => c.code !== REMAINDER_COMPONENT);
        for (const c of others) put(`calc_${c.code}`, `IF(${mode}="${MODE_AMOUNTS}",N(${at(`amt_${c.code}`, r)}),ROUND(N(${gross})*N(${at(`pct_${c.code}`, r)})/100,2))`);
        put(`calc_${REMAINDER_COMPONENT}`, `IF(${mode}="${MODE_AMOUNTS}",N(${at(`amt_${REMAINDER_COMPONENT}`, r)}),ROUND(N(${gross})-SUM(${others.map((c) => at(`calc_${c.code}`, r)).join(",")}),2))`);
        put("calc_gross", `IF(${mode}="${MODE_AMOUNTS}",SUM(${earn.map((c) => at(`calc_${c.code}`, r)).join(",")}),N(${gross}))`);
        put("pct_total", `SUM(${earn.map((c) => at(`pct_${c.code}`, r)).join(",")})`);
        put("split_ok", `IF(COUNTA($A${r}:$${colLetter(L.lastInput)}${r})=0,"",IF(${mode}="${MODE_AMOUNTS}",IF(${at("calc_gross", r)}>0,"OK","CHECK"),IF(ROUND(${at("pct_total", r)},4)=100,"OK","CHECK")))`);
      }
      put("row_check", rowCheckFormula(L, r, extraChecks(L, r, layouts)));
    }

    // what is wrong stands out
    const rc = L.calc.get("row_check");
    if (rc) {
      const R = colLetter(rc);
      ws.addConditionalFormatting({ ref: `${R}2:${R}${cap.formulaRows + 1}`, rules: [
        { type: "expression", priority: 1, formulae: [`OR(LEFT(${R}2,7)="Missing",LEFT(${R}2,5)="Check")`], style: { fill: cfFill(COLOURS.bad), font: { color: { argb: COLOURS.badText } } } },
        { type: "expression", priority: 2, formulae: [`${R}2="OK"`], style: { fill: cfFill(COLOURS.good), font: { color: { argb: COLOURS.goodText } } } },
      ] });
    }
    if (def.key === "SITES_QUOTA") {
      const B = colLetter(L.calc.get("balance") as number);
      ws.addConditionalFormatting({ ref: `${B}2:${B}${cap.formulaRows + 1}`, rules: [{ type: "expression", priority: 1, formulae: [`AND(ISNUMBER(${B}2),${B}2<0)`], style: { fill: cfFill(COLOURS.bad), font: { bold: true, color: { argb: COLOURS.badText } } } }] });
    }
    if (def.key === "SALARY_STRUCTURE") {
      const S = colLetter(L.calc.get("split_ok") as number);
      ws.addConditionalFormatting({ ref: `${S}2:${S}${cap.formulaRows + 1}`, rules: [{ type: "expression", priority: 1, formulae: [`${S}2="CHECK"`], style: { fill: cfFill(COLOURS.bad), font: { bold: true, color: { argb: COLOURS.badText } } } }] });
    }
  }

  // PAY_COMPONENTS: the seed rows. The code, name, type and method are fixed (they match the salary structure columns), so those cells are locked.
  {
    const ws = sheet("PAY_COMPONENTS");
    const L = layouts.PAY_COMPONENTS;
    components.forEach((c, i) => {
      const r = i + 2;
      const v: Record<string, string | number> = { component_code: c.code, component_name: c.name, type: c.type, calc_method: c.calc, taxable: c.taxable ? "Yes" : "No", pensionable: c.pensionable ? "Yes" : "No", nhf_base: c.nhfBase ? "Yes" : "No", on_payslip: c.onPayslip ? "Yes" : "No", display_order: c.order };
      for (const [k, val] of Object.entries(v)) {
        const cell = ws.getCell(r, L.col.get(k) as number);
        cell.value = val;
        if (["component_code", "component_name", "type", "calc_method"].includes(k)) {
          cell.protection = { locked: true };
          cell.fill = solid(COLOURS.calcCell);
        } else cell.protection = { locked: false };
      }
    });
  }

  // the fictional example
  if (opts.sample) {
    for (const def of defs) {
      if (def.key === "PAY_COMPONENTS") continue;
      const ws = sheet(def.key);
      const L = layouts[def.key];
      SAMPLE[def.key].forEach((row, i) => {
        for (const field of def.fields) {
          const raw = row[field.key];
          if (raw === undefined || raw === "") continue;
          const cell = ws.getCell(i + 2, L.col.get(field.key) as number);
          cell.value = field.type === "date" && typeof raw === "string" ? isoToDate(raw) : raw;
        }
      });
    }
  }

  buildReadMe(wb, sheet("READ_ME"), defs, modules);
  buildSummary(sheet("VALIDATION_SUMMARY"), layouts);
  buildColumnGuide(sheet("SAMPLE_DATA"), defs);
  buildMeta(sheet("META"), modules, opts.generatedAt ?? new Date(), components);
  sheet("META").state = "hidden";

  // protect every sheet, without a password (the cells a person types in are unlocked)
  for (const ws of sheets.values()) {
    await ws.protect("", { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true, autoFilter: true });
  }
  return wb;
}

export async function buildTemplate(opts: TemplateOptions = {}): Promise<Buffer> {
  const wb = await buildWorkbook(opts);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ───────────────────────────── the other sheets ─────────────────────────────

function buildReadMe(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, defs: SheetDef[], modules: readonly ModuleKey[]) {
  void wb;
  ws.getColumn(1).width = 26;
  ws.getColumn(2).width = 110;
  let r = 1;
  const line = (a: string, b = "", style?: "title" | "head") => {
    ws.getCell(r, 1).value = a;
    ws.getCell(r, 2).value = b;
    ws.getCell(r, 2).alignment = { wrapText: true, vertical: "top" };
    ws.getCell(r, 1).alignment = { vertical: "top", wrapText: true };
    if (style === "title") ws.getCell(r, 1).font = { bold: true, size: 16 };
    if (style === "head") ws.getCell(r, 1).font = { bold: true, size: 12 };
    r++;
  };
  line("WorkforcePay bulk onboarding workbook", "", "title");
  line("Template version", TEMPLATE_VERSION);
  line("Schema fingerprint", schemaHash().slice(0, 16));
  line("Modules switched on", modules.length ? `Payroll and ${modules.join(", ")}` : "Payroll only (the HR and billing columns are hidden, not removed)");
  r++;
  line("How to fill it", "", "head");
  line("1", "Fill the sheets in this order: LISTS (check the grades, payroll groups, payment batches and shift patterns are yours), CLIENTS, SITES_QUOTA, SALARY_STRUCTURE, GUARDS. OPENING_BALANCES and PERIOD_INPUTS are optional.");
  line("2", "Type or pick only in the tinted cells. Pick from the drop-down where there is one. Dates are day/month/year. Money is in Naira to the kobo (for example 150000.00).");
  line("3", "The 'Row check' column on each sheet says what is wrong on that row. VALIDATION_SUMMARY counts the rows that need attention and says READY TO UPLOAD or FIX ERRORS.");
  line("4", "The formulas help you while you fill the sheet in. The server works everything out again when you upload, and its figures are the ones that count.");
  r++;
  line("Colour legend", "", "head");
  for (const [label, argb, text] of [["Required", COLOURS.required, "A required column. The row cannot be imported if it is blank."], ["Conditional", COLOURS.conditional, "Required only when its rule says so (read the note on the heading)."], ["Optional", COLOURS.optional, "May be left blank."], ["Calculated", COLOURS.calc, "A formula. Locked: you cannot type here."]] as const) {
    line(label, text);
    ws.getCell(r - 1, 1).fill = solid(argb);
    ws.getCell(r - 1, 1).font = { bold: true, color: { argb: argb === COLOURS.calc ? "FF000000" : "FFFFFFFF" } };
  }
  line("Tinted cell", "A cell you fill in.");
  ws.getCell(r - 1, 1).fill = solid(COLOURS.input);
  r++;
  line("Rules", "", "head");
  line("Do not", "Rename a sheet, change or move a heading, insert or delete a column, or paste over the locked cells. The upload is refused if the template version or the schema fingerprint does not match.");
  line("Salary structure", "A change of contract or minimum wage is a NEW row with a new 'Effective from' date. Never overwrite an old row. Rows for the same client, grade and site must not overlap. The percentages are of the gross and must total 100; any rounding difference goes to Basic.");
  line("Quota", "SITES_QUOTA shows how many guards are filled against the contracted headcount. Over quota is a warning you can acknowledge, not an error.");
  line("Gross override", "A guard's gross override does not change pay by itself: it becomes a pending proposal that someone else has to approve.");
  line("Pay frequency", "Monthly only. Pay day, proration method and overtime rule must equal the company's settings for now.");
  line("Sensitive data", "NIN, bank and account details are personal data. Keep the file safe and delete it when you have uploaded it. The system encrypts the uploaded copy.");
  r++;
  line("Sheets", "", "head");
  for (const d of defs) line(d.key, `${d.purpose}${d.optional ? " (optional)" : ""}`);
  line("VALIDATION_SUMMARY", "Counts and status. Do not edit.");
  line("SAMPLE_DATA", "A guide to every column with an example. For a filled example, run: npm run onboarding:template -- --sample");
}

function buildSummary(ws: ExcelJS.Worksheet, layouts: Record<SheetKey, Layout>) {
  ws.columns = [{ width: 24 }, { width: 14 }, { width: 22 }, { width: 22 }, { width: 22 }];
  ["Sheet", "Rows filled", "Rows to fix", "First row to fix", "Go to it"].forEach((h, i) => {
    const c = ws.getCell(1, i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = solid(COLOURS.required);
  });
  const keys: SheetKey[] = ["CLIENTS", "SITES_QUOTA", "SALARY_STRUCTURE", "GUARDS", "OPENING_BALANCES", "PERIOD_INPUTS"];
  keys.forEach((k, i) => {
    const r = i + 2;
    const L = layouts[k];
    const cap = CAPACITY[k];
    const rc = colLetter(L.calc.get("row_check") as number);
    const range = `${k}!$${rc}$2:$${rc}$${cap.formulaRows + 1}`;
    const first = `${k}!$A$2:$A$${cap.formulaRows + 1}`;
    ws.getCell(r, 1).value = k;
    ws.getCell(r, 2).value = { formula: `COUNTIF(${range},"?*")` };
    ws.getCell(r, 3).value = { formula: `COUNTIF(${range},"Missing*")+COUNTIF(${range},"Check*")` };
    ws.getCell(r, 4).value = { formula: `IF(C${r}=0,"none",MIN(IFERROR(MATCH("Missing*",${range},0),999999),IFERROR(MATCH("Check*",${range},0),999999))+1)` };
    ws.getCell(r, 5).value = { formula: `IF(C${r}=0,"",HYPERLINK("#'${k}'!A"&D${r},"Go to row "&D${r}))` };
    void first;
  });
  const n = keys.length + 3;
  ws.getCell(n, 1).value = "Sites over quota (a warning)";
  const L = layouts.SITES_QUOTA;
  const B = colLetter(L.calc.get("balance") as number);
  ws.getCell(n, 2).value = { formula: `COUNTIF(SITES_QUOTA!$${B}$2:$${B}$${CAPACITY.SITES_QUOTA.formulaRows + 1},"<0")` };
  ws.getCell(n + 1, 1).value = "Salary rows with a split to check";
  const S = colLetter(layouts.SALARY_STRUCTURE.calc.get("split_ok") as number);
  ws.getCell(n + 1, 2).value = { formula: `COUNTIF(SALARY_STRUCTURE!$${S}$2:$${S}$${CAPACITY.SALARY_STRUCTURE.formulaRows + 1},"CHECK")` };
  ws.getCell(n + 3, 1).value = "STATUS";
  ws.getCell(n + 3, 1).font = { bold: true, size: 14 };
  ws.getCell(n + 3, 2).value = { formula: `IF(AND(SUM(C2:C${keys.length + 1})=0,B2>0,B3>0,B4>0,B5>0),"READY TO UPLOAD","FIX ERRORS")` };
  ws.getCell(n + 3, 2).font = { bold: true, size: 14 };
  ws.mergeCells(n + 3, 2, n + 3, 4);
  ws.addConditionalFormatting({ ref: `B${n + 3}`, rules: [
    { type: "expression", priority: 1, formulae: [`B${n + 3}="READY TO UPLOAD"`], style: { fill: cfFill(COLOURS.good), font: { color: { argb: COLOURS.goodText } } } },
    { type: "expression", priority: 2, formulae: [`B${n + 3}="FIX ERRORS"`], style: { fill: cfFill(COLOURS.bad), font: { color: { argb: COLOURS.badText } } } },
  ] });
  ws.getCell(n + 5, 1).value = "READY TO UPLOAD means there is at least one row on CLIENTS, SITES_QUOTA, SALARY_STRUCTURE and GUARDS and no row needs fixing. The server checks everything again.";
}

function buildColumnGuide(ws: ExcelJS.Worksheet, defs: SheetDef[]) {
  ws.columns = [{ width: 20 }, { width: 34 }, { width: 14 }, { width: 14 }, { width: 28 }, { width: 70 }, { width: 34 }];
  ["Sheet", "Column", "Need", "Type", "Example", "Rule", "Goes to"].forEach((h, i) => {
    const c = ws.getCell(1, i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = solid(COLOURS.required);
  });
  let r = 2;
  for (const d of defs) {
    for (const x of d.fields) {
      [d.key, x.label, x.need, x.type, x.example, x.rule, x.target].forEach((v, i) => (ws.getCell(r, i + 1).value = v));
      r++;
    }
  }
  ws.getCell(r + 1, 1).value = "All the examples above are invented. For a whole filled example of two clients, run: npm run onboarding:template -- --sample";
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

function buildMeta(ws: ExcelJS.Worksheet, modules: readonly ModuleKey[], at: Date, components: readonly ComponentSeed[]) {
  const rows: Array<[string, string]> = [
    ["template_version", TEMPLATE_VERSION],
    ["schema_hash", schemaHash(components)],
    ["generated_at", at.toISOString()],
    ["modules", modules.join(",")],
    ["components", components.map((c) => c.code).join(",")],
  ];
  rows.forEach(([k, v], i) => {
    ws.getCell(i + 1, 1).value = k;
    ws.getCell(i + 1, 2).value = v;
  });
}
