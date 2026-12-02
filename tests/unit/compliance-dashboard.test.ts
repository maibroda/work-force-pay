import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { filterPolicies, parseDashboardFilters, summarisePolicies, type DashboardPolicy } from "@/lib/compliance-dashboard";
import { reportWorkbook } from "@/lib/report-xlsx";
import { reportPermission } from "@/lib/report-access";

/**
 * Legal governance, PIECE G6: the compliance dashboard's filters and counts, the Excel download of any report, and who may open the four compliance reports. Pure: invented policies.
 */
const row = (ref: string, over: Partial<DashboardPolicy> = {}): DashboardPolicy => ({ ref, name: `Policy ${ref}`, category: "Pay", status: "OUTSTANDING", reviewedOn: null, valuesState: "MISSING", openFindings: 0, ...over });
const rows: DashboardPolicy[] = [
  row("P1", { category: "Leave", status: "APPROVED_AS_BUILT", reviewedOn: "2026-11-10", valuesState: "MATCH" }),
  row("P2", { status: "APPROVED_WITH_AMENDMENTS", reviewedOn: "2026-12-01", valuesState: "DIFFERENT", openFindings: 2 }),
  row("P3", { status: "CONFLICT", reviewedOn: "2026-12-02", valuesState: "MISSING", openFindings: 1 }),
  row("P4", { category: "Leave" }),
  row("P5", { valuesState: "NO_SETTINGS" }),
  row("P6", { category: "Pay", status: "APPROVED_AS_BUILT", reviewedOn: "2026-10-01", valuesState: "MATCH" }),
  row("P7", { category: "Privacy", valuesState: "NO_SETTINGS" }),
];

describe("the dashboard's filters", () => {
  it("reads them from the address and ignores anything it does not know", () => {
    expect(parseDashboardFilters({ status: "CONFLICT", category: "Pay", from: "2026-11-01", to: "2026-12-31" })).toEqual({ status: "CONFLICT", category: "Pay", from: "2026-11-01", to: "2026-12-31" });
    expect(parseDashboardFilters({ status: "NOT_A_STATUS", category: "", from: "yesterday", to: "2026-13-45" })).toEqual({});
    expect(parseDashboardFilters({})).toEqual({});
  });

  it("filters by status, by category, and by the date of the latest review, alone or together", () => {
    expect(filterPolicies(rows, { status: "OUTSTANDING" }).map((r) => r.ref)).toEqual(["P4", "P5", "P7"]);
    expect(filterPolicies(rows, { category: "Leave" }).map((r) => r.ref)).toEqual(["P1", "P4"]);
    expect(filterPolicies(rows, { from: "2026-11-01", to: "2026-12-01" }).map((r) => r.ref)).toEqual(["P1", "P2"]);
    expect(filterPolicies(rows, { status: "APPROVED_AS_BUILT", category: "Pay" }).map((r) => r.ref)).toEqual(["P6"]);
  });

  it("leaves a policy with no review out of a date range (it has no date), and keeps every policy when there is no filter", () => {
    expect(filterPolicies(rows, { from: "2000-01-01" }).map((r) => r.ref)).toEqual(["P1", "P2", "P3", "P6"]);
    expect(filterPolicies(rows, {})).toHaveLength(7);
  });
});

describe("the dashboard's counts", () => {
  it("counts the policies by status, the ones whose settings differ from the approved values, the ones with no values to compare, and the open findings", () => {
    const s = summarisePolicies(rows);
    expect(s.total).toBe(7);
    expect(s.byStatus).toEqual({ OUTSTANDING: 3, APPROVED_AS_BUILT: 2, APPROVED_WITH_AMENDMENTS: 1, CONFLICT: 1 });
    expect(s.differing).toBe(1);
    expect(s.valuesMissing).toBe(2); // P3 (a conflict has none) and P4: P5 and P7 have no setting to compare
    expect(s.openFindings).toBe(3);
  });

  it("counts only what the filter leaves in", () => {
    const s = summarisePolicies(filterPolicies(rows, { category: "Leave" }));
    expect(s.total).toBe(2);
    expect(s.differing).toBe(0);
  });
});

describe("the Excel download of a report", () => {
  it("has the title, the column labels, every row and a totals row, with numbers as numbers", async () => {
    const bytes = await reportWorkbook({
      title: "Payroll policy register",
      columns: [{ key: "ref", label: "Ref" }, { key: "open", label: "Open findings", num: true }],
      rows: [{ ref: "P1", open: 2 }, { ref: "P2", open: 1 }],
      totals: { open: 3 },
    });
    expect(Buffer.from(bytes.slice(0, 2)).toString()).toBe("PK");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as never);
    const ws = wb.worksheets[0];
    expect(ws.name).toBe("Payroll policy register");
    const rowsOut: unknown[][] = [];
    ws.eachRow((r) => rowsOut.push((r.values as unknown[]).slice(1)));
    expect(rowsOut[0]).toEqual(["Ref", "Open findings"]);
    expect(rowsOut[1]).toEqual(["P1", 2]);
    expect(rowsOut[2]).toEqual(["P2", 1]);
    expect(rowsOut[3]).toEqual(["Total", 3]);
  });

  it("keeps a worksheet name Excel accepts (31 characters, none of : \\ / ? * [ ])", async () => {
    const bytes = await reportWorkbook({ title: "A very long report title: with [bad] characters/and more", columns: [{ key: "a", label: "A" }], rows: [] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as never);
    expect(wb.worksheets[0].name.length).toBeLessThanOrEqual(31);
    expect(wb.worksheets[0].name).not.toMatch(/[:\\/?*[\]]/);
  });
});

describe("who may open the compliance reports", () => {
  it("is the register's permission, never the general reports permission alone", () => {
    for (const t of ["policy-register", "policy-reviews", "policy-activations", "policy-findings"]) expect(reportPermission(t)).toBe("policy.view");
    expect(reportPermission("payroll-register")).toBe("reports.view");
  });
});
