import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { cellKey, checkRosterRange, mondayOf, parseRosterImportRows, rotationShiftOn, weekdayIndex } from "@/lib/rosters";
import { readRosterSheet } from "@/lib/roster-sheet";
import { d, iso } from "@/lib/dates";

/** D3 slice 2: rosters. Pure rules, no database. A roster is a plan only. Invented data only. */
describe("weeks and weekdays", () => {
  it("counts Monday as day 0 and Sunday as day 6", () => {
    expect(weekdayIndex(d("2027-03-01"))).toBe(0); // Monday
    expect(weekdayIndex(d("2027-03-06"))).toBe(5); // Saturday
    expect(weekdayIndex(d("2027-03-07"))).toBe(6); // Sunday
  });
  it("finds the Monday of a week, across a month end", () => {
    expect(iso(mondayOf(d("2027-03-03")))).toBe("2027-03-01");
    expect(iso(mondayOf(d("2027-03-01")))).toBe("2027-03-01");
    expect(iso(mondayOf(d("2027-04-02")))).toBe("2027-03-29");
  });
});

describe("a repeating rotation", () => {
  // Two-week cycle: week 0 is day shift Monday to Friday, week 1 is night shift Monday to Friday, weekends off.
  const cells = new Map<string, string | null>();
  for (let day = 0; day < 5; day++) {
    cells.set(cellKey(0, day), "DAY");
    cells.set(cellKey(1, day), "NIGHT");
  }
  const on = (anchor: string, offset: number, date: string) => rotationShiftOn(2, cells, d(anchor), offset, d(date));

  it("follows the pattern from the start week and repeats after the cycle", () => {
    expect(on("2027-03-01", 0, "2027-03-01")).toBe("DAY");
    expect(on("2027-03-01", 0, "2027-03-05")).toBe("DAY");
    expect(on("2027-03-01", 0, "2027-03-06")).toBeNull(); // Saturday: off
    expect(on("2027-03-01", 0, "2027-03-08")).toBe("NIGHT");
    expect(on("2027-03-01", 0, "2027-03-15")).toBe("DAY"); // the cycle starts again
    expect(on("2027-03-01", 0, "2027-03-22")).toBe("NIGHT");
  });
  it("a person starting at another week of the cycle is offset from the others", () => {
    expect(on("2027-03-01", 1, "2027-03-01")).toBe("NIGHT");
    expect(on("2027-03-01", 1, "2027-03-08")).toBe("DAY");
  });
  it("counts weeks from the Monday of the start date and works for dates before it", () => {
    expect(on("2027-03-03", 0, "2027-03-03")).toBe("DAY"); // a Wednesday start is still in week 0
    expect(on("2027-03-03", 0, "2027-03-01")).toBe("DAY"); // the Monday of that same week is still week 0
    expect(on("2027-03-03", 0, "2027-02-26")).toBe("NIGHT"); // the Friday before is in the week before: the cycle wraps backwards
  });
  it("runs across a month end and a year end without a gap", () => {
    expect(on("2027-12-20", 0, "2027-12-27")).toBe("NIGHT");
    expect(on("2027-12-20", 0, "2028-01-03")).toBe("DAY");
  });
  it("a day with no entry in the pattern is a day off", () => {
    expect(rotationShiftOn(1, new Map(), d("2027-03-01"), 0, d("2027-03-02"))).toBeNull();
  });
});

describe("the dates of a roster", () => {
  it("accepts a range and refuses what cannot be right", () => {
    expect(checkRosterRange("2027-03-01", "2027-03-31")).toBeNull();
    expect(checkRosterRange("2027-03-01", "2027-03-01")).toBeNull(); // one day is allowed
    expect(checkRosterRange("2027-03-10", "2027-03-01")).toMatch(/end/i);
    expect(checkRosterRange("2027-3-1", "2027-03-31")).toMatch(/start/i);
    expect(checkRosterRange("2027-03-01", "not a date")).toMatch(/end/i);
    expect(checkRosterRange("2027-01-01", "2028-01-02")).toMatch(/366/); // more than a year and a day
  });
});

describe("reading the rows of an import", () => {
  const raw = (r: number, e: unknown, dt: unknown, s: unknown) => ({ row: r, employeeNumber: e, date: dt, shift: s });
  it("accepts good rows, with OFF (any letter case) meaning a day off, and a real date from a spreadsheet", () => {
    const r = parseRosterImportRows([raw(2, "EMP-001", "2027-03-01", "d12"), raw(3, "EMP-001", "2027-03-02", "OFF"), raw(4, " EMP-002 ", new Date(Date.UTC(2027, 2, 1)), "N12")]);
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual([
      { row: 2, employeeNumber: "EMP-001", date: "2027-03-01", shiftCode: "D12" },
      { row: 3, employeeNumber: "EMP-001", date: "2027-03-02", shiftCode: null },
      { row: 4, employeeNumber: "EMP-002", date: "2027-03-01", shiftCode: "N12" },
    ]);
  });
  it("says which row is wrong and why", () => {
    const r = parseRosterImportRows([raw(2, "", "2027-03-01", "D12"), raw(3, "EMP-1", "1 March", "D12"), raw(4, "EMP-1", "2027-03-01", ""), raw(5, "EMP-1", "2027-03-02", "D12")]);
    expect(r.errors.map((e) => e.row)).toEqual([2, 3, 4]);
    expect(r.errors[0].message).toMatch(/employee number/i);
    expect(r.errors[1].message).toMatch(/date/i);
    expect(r.errors[2].message).toMatch(/shift/i);
    expect(r.entries.map((e) => e.row)).toEqual([5]);
  });
  it("refuses the same person and date twice in one file", () => {
    const r = parseRosterImportRows([raw(2, "EMP-1", "2027-03-01", "D12"), raw(3, "emp-1", "2027-03-01", "N12")]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ row: 3 });
    expect(r.errors[0].message).toMatch(/row 2|twice|again/i);
  });
});

describe("reading an Excel sheet", () => {
  async function sheet(rows: unknown[][]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Roster");
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  it("reads the three columns whatever their order or capital letters, with the row number as in Excel", async () => {
    const buf = await sheet([
      ["shift", "Employee Number", "DATE"],
      ["D12", "EMP-001", new Date(Date.UTC(2027, 2, 1))],
      ["OFF", "EMP-001", "2027-03-02"],
    ]);
    const rows = await readRosterSheet(buf);
    expect(rows).toEqual([
      { row: 2, employeeNumber: "EMP-001", date: new Date(Date.UTC(2027, 2, 1)), shift: "D12" },
      { row: 3, employeeNumber: "EMP-001", date: "2027-03-02", shift: "OFF" },
    ]);
  });
  it("says what is missing when a column is not there, and refuses a file that is not a spreadsheet", async () => {
    await expect(readRosterSheet(await sheet([["Employee number", "Date"], ["EMP-001", "2027-03-01"]]))).rejects.toThrow(/shift/i);
    await expect(readRosterSheet(Buffer.from("this is not a spreadsheet"))).rejects.toThrow(/excel|spreadsheet|\.xlsx/i);
  });
  it("skips empty rows", async () => {
    const rows = await readRosterSheet(await sheet([["Employee number", "Date", "Shift"], ["EMP-001", "2027-03-01", "D12"], [], [null, null, null], ["EMP-002", "2027-03-01", "N12"]]));
    expect(rows.map((r) => r.employeeNumber)).toEqual(["EMP-001", "EMP-002"]);
  });
});
