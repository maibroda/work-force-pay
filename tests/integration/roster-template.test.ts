import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { createShiftDefinition, setShiftDefinitionActive } from "@/server/services/shift-definitions";
import { createRoster, importRosterEntries } from "@/server/services/rosters";
import { rosterImportTemplate } from "@/server/services/roster-template";
import { excelBase64ToCsv } from "@/server/services/import-sheet";
import { readRosterSheet } from "@/lib/roster-sheet";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * The Excel format of the roster import, built for one roster, and reading an Excel file for the importers.
 * Reading and building files only: nothing here saves anything but the one import that is tested end to end. 2089-03-07 is a Monday. Invented data only.
 */
const Y = 2086;
const M = (n: number) => `2089-03-${String(n).padStart(2, "0")}`;
const day = { name: "12-hour Day", start: "07:00", end: "19:00", unpaidBreakMinutes: 60, isNight: false };

const open = async (buf: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  return wb;
};

describe("the roster import template", () => {
  let w: AttendanceWorld;
  let rosterId: string;

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    await createShiftDefinition(w.ops, { ...day, code: "D12" });
    await createShiftDefinition(w.ops, { ...day, code: "N12", name: "12-hour Night", start: "19:00", end: "07:00", unpaidBreakMinutes: 0, isNight: true });
    const old = await createShiftDefinition(w.ops, { ...day, code: "OLD1", name: "Old" });
    await setShiftDefinitionActive(w.ops, old.id, false);
    rosterId = (await createRoster(w.ops, { beatId: w.beat.id, name: "Template week", startDate: M(7), endDate: M(13) })).id;
  });

  it("lists the active shift codes and the people deployed at the site, and names the roster and its dates", async () => {
    const { buffer, fileName } = await rosterImportTemplate(w.ops, rosterId);
    expect(fileName).toMatch(/\.xlsx$/);
    const wb = await open(buffer);
    expect(wb.getWorksheet("Shift codes")!.getColumn(1).values.slice(2)).toEqual(["D12", "N12", "OFF"]); // the retired shift is not offered
    const people = wb.getWorksheet("People")!.getColumn(1).values.slice(2);
    expect(people).toEqual(expect.arrayContaining([w.emp.employeeNumber, w.emp2.employeeNumber]));
    const how = wb.getWorksheet("How to fill in")!.getSheetValues().flat().join(" ");
    expect(how).toContain("Template week");
    expect(how).toContain(M(7));
    expect(how).toContain(M(13));
  });

  it("is a format that imports: filled in and read back, it saves the entries", async () => {
    const wb = await open((await rosterImportTemplate(w.ops, rosterId)).buffer);
    const ws = wb.getWorksheet("Roster")!;
    ws.getRow(2).values = [w.emp.employeeNumber, new Date(Date.UTC(2089, 2, 7)), "D12"];
    ws.getRow(3).values = [w.emp2.employeeNumber, M(8), "OFF"];
    const rows = await readRosterSheet(Buffer.from(await wb.xlsx.writeBuffer()));
    const r = await importRosterEntries(w.ops, rosterId, rows);
    expect(r.errors).toEqual([]);
    expect(r.saved).toBe(2);
  });

  it("is open only to those who manage operations, as the import is", async () => {
    for (const who of [w.auditor, w.payroll, w.fin]) await expect(rosterImportTemplate(who, rosterId)).rejects.toThrow(/permission/i);
    const employee = await attendanceActor(w.t.org.id, "EMPLOYEE", uid());
    await expect(rosterImportTemplate(employee, rosterId)).rejects.toThrow(/permission/i);
  });

  it("is not available for another company's roster", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", uid());
    await expect(rosterImportTemplate(other, rosterId)).rejects.toThrow(/not found/i);
  });
});

describe("reading an Excel file for an importer", () => {
  const b64 = async (rows: unknown[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data");
    for (const r of rows) ws.addRow(r as ExcelJS.CellValue[]);
    return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
  };

  it("gives the CSV text the importer checks", async () => {
    const csv = await excelBase64ToCsv(await b64([["Name", "Amount"], ["Ada", 45000]]));
    expect(csv.split(/\r?\n/).filter(Boolean)).toEqual(["Name,Amount", "Ada,45000"]);
  });

  it("says in plain words when the file is empty, is not an Excel file or is too large", async () => {
    await expect(excelBase64ToCsv("")).rejects.toThrow(/empty/i);
    await expect(excelBase64ToCsv(undefined)).rejects.toThrow(/empty/i);
    await expect(excelBase64ToCsv(Buffer.from("name,age\nAda,30\n").toString("base64"))).rejects.toThrow(/could not be read/i);
    await expect(excelBase64ToCsv("A".repeat(3 * 1024 * 1024))).rejects.toThrow(/2 MB/);
  });
});
