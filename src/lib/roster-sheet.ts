import ExcelJS from "exceljs";
import type { RawRosterRow } from "@/lib/rosters";

/** The largest file an import will read: a roster sheet is a few thousand short rows. */
export const ROSTER_SHEET_MAX_BYTES = 2 * 1024 * 1024;

const cellValue = (v: ExcelJS.CellValue): unknown => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return cellValue(v.result as ExcelJS.CellValue); // a formula: its value
    if ("text" in v && typeof v.text === "string") return v.text; // a link: its words
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    return "";
  }
  return v;
};

/**
 * Reads the first sheet of an Excel file (.xlsx) into rows for a roster import. The first row is the heading row and must name three columns
 * (Employee number, Date, Shift) in any order and any letter case. Empty rows are skipped. `row` is the row number as Excel shows it.
 * Reading only: nothing is changed here.
 */
export async function readRosterSheet(buffer: Buffer): Promise<RawRosterRow[]> {
  if (buffer.length > ROSTER_SHEET_MAX_BYTES) throw new Error("The file is too large. A roster sheet should be under 2 MB.");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new Error("That file could not be read as an Excel spreadsheet. Save it as an Excel Workbook (.xlsx) and try again.");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The Excel file has no sheet.");
  const heading = ws.getRow(1);
  const col: Record<"employeeNumber" | "date" | "shift", number> = { employeeNumber: 0, date: 0, shift: 0 };
  heading.eachCell((cell, n) => {
    const t = String(cellValue(cell.value)).trim().toLowerCase().replace(/\s+/g, " ");
    if (t === "employee number" || t === "employee no" || t === "employee no." || t === "employeenumber") col.employeeNumber = n;
    else if (t === "date") col.date = n;
    else if (t === "shift" || t === "shift code") col.shift = n;
  });
  const missing = ([["Employee number", col.employeeNumber], ["Date", col.date], ["Shift", col.shift]] as const).filter(([, n]) => !n).map(([name]) => name);
  if (missing.length) throw new Error(`The first row must have the headings Employee number, Date and Shift. Missing: ${missing.join(", ")}.`);
  const rows: RawRosterRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    const employeeNumber = cellValue(row.getCell(col.employeeNumber).value);
    const date = cellValue(row.getCell(col.date).value);
    const shift = cellValue(row.getCell(col.shift).value);
    if ([employeeNumber, date, shift].every((v) => v === "" || v === null)) return;
    rows.push({ row: n, employeeNumber, date, shift });
  });
  return rows;
}
