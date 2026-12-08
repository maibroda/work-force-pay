import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { checkImport as checkEmployees, importTemplateCsv as employeeTemplateCsv, IMPORT_COLUMNS, parseCsv } from "@/lib/employee-import";
import { checkInputs, inputTemplateCsv } from "@/lib/client-inputs";
import { checkImport as checkSales, IMPORT_KINDS, importTemplateCsv as salesTemplateCsv } from "@/lib/sales/import";
import { readRosterSheet } from "@/lib/roster-sheet";
import { NIGERIA_STATES } from "@/lib/nigeria-states";
import { csvTemplateToXlsx, employeeTemplateXlsx, isExcelFile, rosterTemplateXlsx, SHEET_MAX_BYTES, SHEET_MAX_ROWS, xlsxToCsvText } from "@/lib/sheet-import";

/**
 * Excel files for every import: reading a filled .xlsx into the same CSV text the importers already check, and the downloadable Excel templates.
 * Reading and building files only: nothing here saves anything. Invented data only.
 */
async function book(fill: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  fill(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const sheetOf = (rows: ExcelJS.CellValue[][]) => book((wb) => {
  const ws = wb.addWorksheet("Data");
  for (const r of rows) ws.addRow(r);
});

describe("isExcelFile", () => {
  it("recognises .xlsx by name, in any letter case, and nothing else", () => {
    expect(isExcelFile("staff.xlsx")).toBe(true);
    expect(isExcelFile("STAFF.XLSX")).toBe(true);
    expect(isExcelFile("staff.csv")).toBe(false);
    expect(isExcelFile("staff.xls")).toBe(false);
    expect(isExcelFile("xlsx")).toBe(false);
  });
});

describe("reading an Excel file as CSV text", () => {
  it("turns the first sheet into rows, one line per row", async () => {
    const csv = await xlsxToCsvText(await sheetOf([["First name", "Last name"], ["Ada", "Okafor"], ["Bola", "Ade"]]));
    expect(parseCsv(csv, ",")).toEqual([["First name", "Last name"], ["Ada", "Okafor"], ["Bola", "Ade"]]);
  });

  it("writes a date cell as YYYY-MM-DD, whatever the person's date format", async () => {
    const csv = await xlsxToCsvText(await sheetOf([["Date"], [new Date(Date.UTC(2026, 11, 7))]]));
    expect(parseCsv(csv, ",")[1]).toEqual(["2026-12-07"]);
  });

  it("writes numbers plainly, without floating-point noise", async () => {
    const csv = await xlsxToCsvText(await sheetOf([["A", "B", "C", "D"], [12, 0.1 + 0.2, 1234567890123, -5.5]]));
    expect(parseCsv(csv, ",")[1]).toEqual(["12", "0.3", "1234567890123", "-5.5"]);
  });

  it("reads the value of a formula, a link's words, rich text, a yes/no and an error", async () => {
    const csv = await xlsxToCsvText(
      await sheetOf([
        ["F", "L", "R", "B", "E"],
        [{ formula: "1+1", result: 2 }, { text: "a@example.com", hyperlink: "mailto:a@example.com" }, { richText: [{ text: "Hello " }, { text: "there", font: { bold: true } }] }, true, { error: "#N/A" } as ExcelJS.CellErrorValue],
      ]),
    );
    expect(parseCsv(csv, ",")[1]).toEqual(["2", "a@example.com", "Hello there", "TRUE", "#N/A"]);
  });

  it("quotes commas, quotation marks and line breaks so they come back unchanged", async () => {
    const tricky = ['Smith, John', 'He said "hi"', "two\nlines"];
    const csv = await xlsxToCsvText(await sheetOf([["A", "B", "C"], tricky]));
    expect(parseCsv(csv, ",")[1]).toEqual(tricky);
  });

  it("skips empty rows, trims empty cells at the end of a row and keeps empty cells in the middle", async () => {
    const csv = await xlsxToCsvText(await sheetOf([["A", "B", "C"], [], ["x", null, "z", null, null], [null, null, null]]));
    expect(parseCsv(csv, ",")).toEqual([["A", "B", "C"], ["x", "", "z"]]);
  });

  it("reads only the first sheet", async () => {
    const buf = await book((wb) => {
      wb.addWorksheet("One").addRow(["first"]);
      wb.addWorksheet("Two").addRow(["second"]);
    });
    expect(parseCsv(await xlsxToCsvText(buf), ",")).toEqual([["first"]]);
  });

  it("gives empty text for an empty sheet, so the importer says the file has no rows", async () => {
    expect(await xlsxToCsvText(await book((wb) => void wb.addWorksheet("Empty")))).toBe("");
  });

  it("refuses something that is not an Excel file, a file that is too large and a sheet with too many rows", async () => {
    await expect(xlsxToCsvText(Buffer.from("name,age\nAda,30\n"))).rejects.toThrow(/could not be read/i);
    await expect(xlsxToCsvText(Buffer.alloc(SHEET_MAX_BYTES + 1))).rejects.toThrow(/too large/i);
    const many = await book((wb) => {
      const ws = wb.addWorksheet("Many");
      for (let i = 0; i <= SHEET_MAX_ROWS + 1; i++) ws.addRow([`row ${i}`]);
    });
    await expect(xlsxToCsvText(many)).rejects.toThrow(/more than/i);
    await expect(xlsxToCsvText(await book(() => undefined))).rejects.toThrow(/no sheet/i);
  });
});

describe("the Excel templates", () => {
  const notes = ["Keep the heading row.", "Delete the example row."];

  it("hold the same headings and example rows as the CSV template, on the first sheet, with a sheet of instructions after it", async () => {
    const buf = await csvTemplateToXlsx(employeeTemplateCsv(), { sheetName: "Employees", notes });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Employees", "How to fill in"]);
    // the same cells; only the empty cells at the end of a row are left off, which the importers read as empty anyway
    const trimmed = parseCsv(employeeTemplateCsv(), ",").map((r) => {
      const x = [...r];
      while (x.length && x[x.length - 1] === "") x.pop();
      return x;
    });
    expect(parseCsv(await xlsxToCsvText(buf), ",")).toEqual(trimmed);
    expect(wb.worksheets[0].getRow(1).getCell(1).value).toBe(IMPORT_COLUMNS[0].header);
    expect(wb.worksheets[0].getRow(1).font?.bold).toBe(true);
    expect(wb.worksheets[0].views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    const text = wb.worksheets[1].getSheetValues().flat().join(" ");
    expect(text).toContain("Keep the heading row.");
    expect(text).toContain("Delete the example row.");
  });

  it("make every column text, so a phone or account number keeps its leading zero", async () => {
    const buf = await csvTemplateToXlsx("Phone,Account\r\n08031234567,0123456789\r\n", { sheetName: "T", notes });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    expect(ws.getCell("A2").numFmt).toBe("@");
    expect(ws.getColumn(2).numFmt).toBe("@");
    expect(ws.getCell("A2").value).toBe("08031234567");
    expect(parseCsv(await xlsxToCsvText(buf), ",")[1]).toEqual(["08031234567", "0123456789"]);
  });

  it("are checked by each importer exactly as the CSV template is", async () => {
    const empRef = { categories: [], departments: [], existing: [], today: "2026-12-07" };
    const viaExcel = async (csv: string, notes2 = notes) => xlsxToCsvText(await csvTemplateToXlsx(csv, { sheetName: "T", notes: notes2 }));
    expect(checkEmployees(await viaExcel(employeeTemplateCsv()), empRef)).toEqual(checkEmployees(employeeTemplateCsv(), empRef));
    const inRef = { employees: [], existing: [] };
    expect(checkInputs(await viaExcel(inputTemplateCsv()), inRef)).toEqual(checkInputs(inputTemplateCsv(), inRef));
    for (const kind of IMPORT_KINDS) expect(checkSales(kind, await viaExcel(salesTemplateCsv(kind)))).toEqual(checkSales(kind, salesTemplateCsv(kind)));
  });
});

describe("the roster template", () => {
  const input = {
    rosterName: "March week",
    from: "2089-03-07",
    to: "2089-03-13",
    shifts: [{ code: "D12", name: "12-hour Day", start: "07:00", end: "19:00" }, { code: "N12", name: "12-hour Night", start: "19:00", end: "07:00" }],
    people: [{ employeeNumber: "EMP-000001", name: "Ada Okafor" }, { employeeNumber: "EMP-000002", name: "Bola Ade" }],
  };

  it("has the three headings the import needs and no rows, so nothing is imported by accident", async () => {
    const buf = await rosterTemplateXlsx(input);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Roster", "Shift codes", "People", "How to fill in"]);
    expect(wb.worksheets[0].getRow(1).values).toEqual([undefined, "Employee number", "Date", "Shift"]);
    expect(wb.worksheets[0].actualRowCount).toBe(1);
    expect(await readRosterSheet(buf)).toEqual([]);
  });

  it("lists the shift codes (with OFF for a day off) and the people deployed at the site", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await rosterTemplateXlsx(input)) as unknown as ExcelJS.Buffer);
    const col = (name: string, n: number) => wb.getWorksheet(name)!.getColumn(n).values.slice(2);
    expect(col("Shift codes", 1)).toEqual(["D12", "N12", "OFF"]);
    expect(col("People", 1)).toEqual(["EMP-000001", "EMP-000002"]);
    expect(col("People", 2)).toEqual(["Ada Okafor", "Bola Ade"]);
    const how = wb.getWorksheet("How to fill in")!.getSheetValues().flat().join(" ");
    expect(how).toContain("March week");
    expect(how).toContain("2089-03-07");
  });

  it("reads back as entries once someone has filled it in, with a typed date or a date cell", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await rosterTemplateXlsx(input)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("Roster")!;
    ws.getRow(2).values = ["EMP-000001", new Date(Date.UTC(2089, 2, 7)), "D12"];
    ws.getRow(3).values = ["EMP-000002", "2089-03-08", "OFF"];
    const rows = await readRosterSheet(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ row: 2, employeeNumber: "EMP-000001", shift: "D12" });
    expect(rows[1]).toMatchObject({ row: 3, date: "2089-03-08", shift: "OFF" });
  });

  it("still works for a site with no one deployed or a company with no shifts", async () => {
    const buf = await rosterTemplateXlsx({ ...input, shifts: [], people: [] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    expect(wb.getWorksheet("Shift codes")!.getColumn(1).values.slice(2)).toEqual(["OFF"]);
    expect(wb.getWorksheet("People")!.actualRowCount).toBe(1);
  });
});

describe("pick-lists in a template", () => {
  const csv = "Name,State of Residence,Other\r\nAda,Lagos,x\r\n";
  const list = { header: "State of Residence", sheetName: "States", title: "State of residence", values: [...NIGERIA_STATES] };

  it("add a drop-down of the allowed names to that column, and a sheet that lists them", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await csvTemplateToXlsx(csv, { sheetName: "T", notes: ["n"], lists: [list] })) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["T", "How to fill in", "States"]);
    const states = wb.getWorksheet("States")!;
    expect(states.getCell("A1").value).toBe("State of residence");
    expect(states.getColumn(1).values.slice(2)).toEqual([...NIGERIA_STATES]);
    expect(NIGERIA_STATES).toHaveLength(37); // the 36 states and FCT
    const t = wb.getWorksheet("T")!;
    for (const addr of ["B2", "B3", "B500", "B2000"]) {
      const v = t.getCell(addr).dataValidation;
      expect(v?.type, addr).toBe("list");
      expect(v?.formulae?.[0], addr).toBe(`'States'!$A$2:$A$${NIGERIA_STATES.length + 1}`);
      expect(v?.errorStyle, addr).toBe("stop");
    }
    expect(t.getCell("A3").dataValidation).toBeFalsy(); // only that column
    expect(t.getCell("C3").dataValidation).toBeFalsy();
  });

  it("leave the example row and the importer's reading of the file unchanged", async () => {
    const buf = await csvTemplateToXlsx(csv, { sheetName: "T", notes: ["n"], lists: [list] });
    expect(parseCsv(await xlsxToCsvText(buf), ",")).toEqual([["Name", "State of Residence", "Other"], ["Ada", "Lagos", "x"]]);
  });

  it("are skipped, without failing, when the template has no such column", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await csvTemplateToXlsx("A,B\r\n1,2\r\n", { sheetName: "T", notes: ["n"], lists: [list] })) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["T", "How to fill in"]);
  });

  it("make the employee template offer the state names, and its example state is one of them", async () => {
    const col = IMPORT_COLUMNS.findIndex((c) => c.key === "stateOfResidence") + 1;
    const example = parseCsv(employeeTemplateCsv(), ",")[1][col - 1];
    expect(NIGERIA_STATES as readonly string[]).toContain(example);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await employeeTemplateXlsx()) as unknown as ExcelJS.Buffer);
    expect(wb.getWorksheet("Employees")!.getCell(2, col).dataValidation?.type).toBe("list");
    expect(wb.getWorksheet("States")!.getColumn(1).values.slice(2)).toEqual([...NIGERIA_STATES]);
  });
});
