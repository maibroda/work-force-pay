import ExcelJS from "exceljs";
import { csvField, IMPORT_COLUMNS, importTemplateCsv, parseCsv } from "./employee-import";
import { NIGERIA_STATES } from "./nigeria-states";
import { isExcelFile, SHEET_MAX_BYTES } from "./sheet-file";

export { isExcelFile, SHEET_MAX_BYTES };

/**
 * Excel (.xlsx) files for the imports. Reading and building files only: nothing here saves anything, and every importer still checks every row itself.
 *
 * - Reading: the first sheet of a filled-in file becomes the same CSV text the importers already check, so an Excel file and a CSV file go through exactly the
 *   same checks. Dates become YYYY-MM-DD, numbers are written plainly, a formula gives its value, empty rows are skipped.
 * - Templates: the downloadable Excel format of an import. Its headings and example rows come from the same place as the CSV template. Every column is text so
 *   that a phone number or an account number keeps its leading zero.
 */
/** Rows with something in them. The importers have their own, smaller limits; this only stops a runaway file. */
export const SHEET_MAX_ROWS = 5000;
export const SHEET_MAX_COLUMNS = 100;

export const cellValue = (v: ExcelJS.CellValue): unknown => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return cellValue(v.result as ExcelJS.CellValue); // a formula: its value
    if ("text" in v && typeof v.text === "string") return v.text; // a link: its words
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    if ("error" in v && typeof v.error === "string") return v.error; // a cell showing #N/A and the like: kept as it reads, so the importer says what is wrong
    return "";
  }
  return v;
};

/** Opens an .xlsx file. Refuses a file over the size limit and anything that is not an Excel workbook. */
export async function readWorkbook(buffer: Buffer | Uint8Array): Promise<ExcelJS.Workbook> {
  if (buffer.length > SHEET_MAX_BYTES) throw new Error("The file is too large. An import file should be under 2 MB.");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new Error("That file could not be read as an Excel spreadsheet. Save it as an Excel Workbook (.xlsx) and try again.");
  }
  return wb;
}

const cellText = (v: ExcelJS.CellValue): string => {
  const x = cellValue(v);
  if (x instanceof Date) return Number.isNaN(x.getTime()) ? "" : x.toISOString().slice(0, 10);
  if (typeof x === "number") return String(Number(x.toPrecision(15)));
  if (typeof x === "boolean") return x ? "TRUE" : "FALSE";
  return String(x);
};

/** The first sheet of an Excel file as CSV text for an importer. Empty text when the sheet has nothing in it. */
export async function xlsxToCsvText(buffer: Buffer | Uint8Array): Promise<string> {
  const wb = await readWorkbook(buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The Excel file has no sheet.");
  const width = ws.columnCount;
  if (width > SHEET_MAX_COLUMNS) throw new Error(`The sheet has more than ${SHEET_MAX_COLUMNS} columns. Remove the columns that are not part of the import.`);
  const lines: string[] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c).value));
    while (cells.length && cells[cells.length - 1].trim() === "") cells.pop();
    if (!cells.length) return;
    if (lines.length >= SHEET_MAX_ROWS) throw new Error(`The sheet has more than ${SHEET_MAX_ROWS} rows. Split the file.`);
    lines.push(cells.map(csvField).join(","));
  });
  return lines.length ? `${lines.join("\r\n")}\r\n` : "";
}

const HEADING_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };

function addNotes(wb: ExcelJS.Workbook, name: string, notes: string[]) {
  const ws = wb.addWorksheet(name);
  ws.getColumn(1).width = 110;
  notes.forEach((line, i) => {
    const cell = ws.addRow([line]).getCell(1);
    cell.alignment = { wrapText: true, vertical: "top" };
    if (i === 0) cell.font = { bold: true };
  });
}

function styleHeading(ws: ExcelJS.Worksheet) {
  const row = ws.getRow(1);
  row.font = { bold: true };
  row.fill = HEADING_FILL;
  row.eachCell((cell) => {
    cell.fill = HEADING_FILL;
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

/**
 * The Excel template of an import that has a CSV template: the same headings and example rows, with every column set to text. A second sheet carries the
 * instructions. The importers read the first sheet only, so the instructions are never imported.
 */
export interface TemplateList {
  /** The heading of the column that gets the drop-down. */
  header: string;
  /** The sheet that lists the allowed values. */
  sheetName: string;
  /** The heading of that list. */
  title: string;
  values: string[];
}
/** Rows of a column that get a drop-down. */
const DROPDOWN_ROWS = 2000;

export async function csvTemplateToXlsx(csv: string, opts: { sheetName: string; notes: string[]; lists?: TemplateList[] }): Promise<Buffer> {
  const rows = parseCsv(csv, ",");
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  const ws = wb.addWorksheet(opts.sheetName);
  const width = Math.max(1, ...rows.map((r) => r.length));
  for (let c = 1; c <= width; c++) {
    const col = ws.getColumn(c);
    col.numFmt = "@";
    col.width = Math.min(40, Math.max(12, ...rows.map((r) => (r[c - 1] ?? "").length + 2)));
  }
  for (const r of rows) {
    const row = ws.addRow(r);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.numFmt = "@";
    });
  }
  styleHeading(ws);
  addNotes(wb, "How to fill in", opts.notes);
  // a pick-list on a column: the allowed names are on their own sheet and the box offers them, so nothing has to be typed. A list whose column is not in the template is left out.
  for (const list of opts.lists ?? []) {
    const at = (rows[0] ?? []).findIndex((h) => h.trim() === list.header);
    if (at < 0 || !list.values.length) continue;
    const sheet = wb.addWorksheet(list.sheetName);
    sheet.addRow([list.title]);
    for (const v of list.values) sheet.addRow([v]);
    sheet.getColumn(1).width = Math.min(40, Math.max(14, list.title.length + 2, ...list.values.map((v) => v.length + 2)));
    styleHeading(sheet);
    const formula = `'${list.sheetName}'!$A$2:$A$${list.values.length + 1}`;
    for (let r = 2; r <= DROPDOWN_ROWS; r++) {
      ws.getCell(r, at + 1).dataValidation = { type: "list", allowBlank: true, formulae: [formula], showErrorMessage: true, errorStyle: "stop", errorTitle: list.title, error: `Choose a name from the ${list.sheetName} sheet.` };
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The Excel template of the employee import: the same headings and example as the CSV one, with a drop-down of the 36 states and FCT on State of Residence. */
export async function employeeTemplateXlsx(): Promise<Buffer> {
  const notes = standardTemplateNotes("Employee import", IMPORT_COLUMNS, [
    "Dates are DD/MM/YYYY or YYYY-MM-DD. Employee numbers are always generated, never imported.",
    "State of Residence: choose the state from the drop-down (the names are on the States sheet). PAYE goes to the tax authority of this state.",
  ]);
  return csvTemplateToXlsx(importTemplateCsv(), { sheetName: "Employees", notes, lists: [{ header: "State of Residence", sheetName: "States", title: "State of residence", values: [...NIGERIA_STATES] }] });
}

export interface RosterTemplateInput {
  rosterName: string;
  /** YYYY-MM-DD */
  from: string;
  to: string;
  shifts: Array<{ code: string; name: string; start: string; end: string }>;
  people: Array<{ employeeNumber: string; name: string }>;
}
/** Rows of the Shift column that get a drop-down of the shift codes. */
const ROSTER_DROPDOWN_ROWS = 2000;

/**
 * The Excel format of the roster import for one roster: a Roster sheet with only the three headings (no rows, so nothing is imported by accident), the company's
 * shift codes (and OFF) with a drop-down on the Shift column, the people deployed at the site, and the instructions.
 */
export async function rosterTemplateXlsx(input: RosterTemplateInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  const roster = wb.addWorksheet("Roster");
  roster.addRow(["Employee number", "Date", "Shift"]);
  roster.getColumn(1).width = 20;
  roster.getColumn(1).numFmt = "@";
  roster.getColumn(2).width = 14;
  roster.getColumn(2).numFmt = "yyyy-mm-dd";
  roster.getColumn(3).width = 12;
  roster.getColumn(3).numFmt = "@";
  styleHeading(roster);

  const shifts = wb.addWorksheet("Shift codes");
  shifts.addRow(["Code", "Name", "Starts", "Ends"]);
  for (const s of input.shifts) shifts.addRow([s.code, s.name, s.start, s.end]);
  shifts.addRow(["OFF", "A day off set on purpose", "", ""]);
  [10, 30, 10, 10].forEach((w, i) => (shifts.getColumn(i + 1).width = w));
  styleHeading(shifts);

  const people = wb.addWorksheet("People");
  people.addRow(["Employee number", "Name (for your reference only)"]);
  for (const p of input.people) people.addRow([p.employeeNumber, p.name]);
  people.getColumn(1).width = 20;
  people.getColumn(2).width = 36;
  styleHeading(people);

  const last = input.shifts.length + 2; // the shift rows and OFF
  for (let r = 2; r <= ROSTER_DROPDOWN_ROWS; r++) {
    roster.getCell(r, 3).dataValidation = { type: "list", allowBlank: true, formulae: [`'Shift codes'!$A$2:$A$${last}`], showErrorMessage: true, errorTitle: "Shift", error: "Choose a code from the Shift codes sheet, or OFF." };
  }

  addNotes(wb, "How to fill in", [
    `Roster import: ${input.rosterName}, ${input.from} to ${input.to}`,
    "Fill in the Roster sheet: one row for each person for each day, under the three headings Employee number, Date and Shift. Keep the headings in row 1.",
    "Employee number: as on the People sheet. Only people deployed at this site on that day are accepted.",
    `Date: a real date such as ${input.from}, inside this roster (${input.from} to ${input.to}).`,
    "Shift: a code from the Shift codes sheet, or OFF for a day off set on purpose. A blank shift is refused.",
    "The same person and date may appear only once. Nothing is saved unless every row is right; the screen says which row is wrong and why.",
    "The other sheets are only for your reference and are not imported. A day you leave out of the sheet is left as it is on the roster.",
  ]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The instructions sheet of a template: what to keep, what each column is, and that nothing is saved until the rows are checked. */
export function standardTemplateNotes(title: string, columns: Array<{ header: string; required: boolean; help?: string }>, extra: string[] = []): string[] {
  return [
    title,
    "Fill in the first sheet. Keep the heading row (row 1) as it is. The order of the columns does not matter, and a column you do not need can be left blank.",
    "The row or rows under the headings are examples: replace them with your own, or delete them.",
    "Every column is formatted as text, so a phone number or an account number keeps its leading zero.",
    ...columns.map((c) => `${c.header}${c.required ? " (required)" : ""}${c.help ? `: ${c.help.replace(/^Required\.\s*/, "")}` : ""}`),
    ...extra,
    "Nothing is saved until every row has been checked and you press Import. Save the file as an Excel Workbook (.xlsx).",
  ];
}
