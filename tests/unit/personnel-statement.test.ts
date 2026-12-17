import { describe, expect, it } from "vitest";
import { statementRows, statementStatus, statementTotals, type StatementAllocation } from "@/lib/personnel-statement";
import { reportPermission } from "@/lib/report-access";

/** THE PERSONNEL EARNINGS STATEMENT (docs/plans/phase-e-invoicing.md, E1): the pure rules. Invented names and figures only. */

const a = (o: Partial<StatementAllocation>): StatementAllocation => ({
  contractId: "c1",
  contractNumber: "K-001",
  contractName: "Site One",
  clientName: "Client One",
  employeeId: "e1",
  employeeNumber: "EMP-000001",
  employeeName: "Ada Test",
  days: 10,
  gross: 100,
  overtime: 0,
  net: 90,
  ...o,
});

describe("the status of a statement", () => {
  it("is CALCULATED, NOT APPROVED until the payroll is approved", () => {
    for (const s of ["DRAFT", "CALCULATED", "REVIEWED", "PENDING_APPROVAL"]) expect(statementStatus(s, null)).toEqual({ approved: false, label: "CALCULATED, NOT APPROVED" });
  });
  it("is APPROVED, with the date, from approval onward (locked, paid, reconciled, archived)", () => {
    const on = new Date("2026-08-31T10:00:00Z");
    for (const s of ["APPROVED", "LOCKED", "PAID", "RECONCILED", "ARCHIVED"]) expect(statementStatus(s, on)).toEqual({ approved: true, label: "APPROVED on 2026-08-31" });
    expect(statementStatus("APPROVED", null).label).toBe("APPROVED");
  });
  it("says a replaced payroll is not final, and never says paid", () => {
    expect(statementStatus("SUPERSEDED", null)).toEqual({ approved: false, label: "REPLACED BY A LATER RUN, NOT FINAL" });
    for (const s of ["PAID", "DRAFT", "SUPERSEDED", "LOCKED"]) expect(statementStatus(s, null).label.toLowerCase()).not.toContain("paid");
  });
});

describe("the rows", () => {
  it("adds one person's allocations to one contract into one row, in exact kobo", () => {
    const rows = statementRows([a({ days: 10.5, gross: 33.33, overtime: 0.1, net: 30.01 }), a({ days: 4.5, gross: 66.67, overtime: 0.2, net: 60.02 })], "X");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ days: 15, gross: 100, overtime: 0.3, net: 90.03, status: "X" }); // 33.33 + 66.67 is exactly 100; 0.1 + 0.2 is exactly 0.3
  });

  it("keeps the same person on two contracts as two rows", () => {
    const rows = statementRows([a({}), a({ contractId: "c2", contractNumber: "K-002", contractName: "Site Two", gross: 50 })], "X");
    expect(rows.map((r) => [r.contractNumber, r.gross])).toEqual([
      ["K-001", 100],
      ["K-002", 50],
    ]);
  });

  it("is ordered by contract number then staff number, the same whatever order it was given", () => {
    const inputs = [
      a({ contractId: "c2", contractNumber: "K-002", employeeId: "e1", employeeNumber: "EMP-000001" }),
      a({ employeeId: "e10", employeeNumber: "EMP-000010" }),
      a({ employeeId: "e2", employeeNumber: "EMP-000002" }),
    ];
    const order = (xs: StatementAllocation[]) => statementRows(xs, "X").map((r) => `${r.contractNumber}/${r.employeeNumber}`);
    expect(order(inputs)).toEqual(["K-001/EMP-000002", "K-001/EMP-000010", "K-002/EMP-000001"]);
    expect(order([...inputs].reverse())).toEqual(order(inputs));
  });

  it("does not change what it was given", () => {
    const inputs = [a({}), a({ gross: 5 })];
    const copy = JSON.parse(JSON.stringify(inputs));
    statementRows(inputs, "X");
    expect(inputs).toEqual(copy);
  });

  it("carries only the fixed columns: no bank, tax, ID or employer-cost figure, and no client billing", () => {
    expect(Object.keys(statementRows([a({})], "X")[0]).sort()).toEqual(["clientName", "contractName", "contractNumber", "days", "employeeName", "employeeNumber", "gross", "net", "overtime", "status"]);
  });
});

describe("the totals", () => {
  it("count each person once however many contracts they worked, and add the money exactly", () => {
    const rows = statementRows([a({ gross: 33.33, net: 30.01 }), a({ contractId: "c2", contractNumber: "K-002", gross: 66.67, net: 60.02 }), a({ employeeId: "e2", employeeNumber: "EMP-000002", gross: 0.01, net: 0.01 })], "X");
    expect(statementTotals(rows)).toEqual({ people: 2, rows: 3, days: 30, gross: 100.01, overtime: 0, net: 90.04 });
  });
  it("are zero for an empty statement", () => {
    expect(statementTotals([])).toEqual({ people: 0, rows: 0, days: 0, gross: 0, overtime: 0, net: 0 });
  });
});

describe("who may open it", () => {
  it("needs the payroll right, not just the general reports right", () => {
    expect(reportPermission("personnel-earnings")).toBe("payroll.view");
  });
});
