/**
 * THE PERSONNEL EARNINGS AND PAYMENT STATEMENT, the pure rules (docs/plans/phase-e-invoicing.md, E1).
 * One row per person per contract per payroll run, added up from the allocations the payroll calculated. Nothing here changes a figure.
 * Money is added in whole kobo (src/lib/money-exact.ts), never as floating-point sums. The columns are fixed and carry no bank, tax or ID number,
 * no employer cost and no client billing.
 */
import { isRunFrom } from "./run-status";
import { koboToNumber, roundPlaces, sumKobo, toKobo } from "./money-exact";

export interface StatementAllocation {
  contractId: string;
  contractNumber: string;
  contractName: string;
  clientName: string;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  days: unknown;
  gross: unknown;
  overtime: unknown;
  net: unknown;
}

export type StatementRow = {
  contractNumber: string;
  contractName: string;
  clientName: string;
  employeeNumber: string;
  employeeName: string;
  days: number;
  gross: number;
  overtime: number;
  net: number;
  /** The statement's status, repeated on every row so a CSV or Excel copy cannot lose it. */
  status: string;
};

/**
 * CALCULATED, NOT APPROVED until Finance approves the payroll; APPROVED (with the date) from approval onward. It never says paid:
 * the bureau records and calculates, it does not move money. A replaced run is marked not final.
 */
export function statementStatus(runStatus: string, approvedAt: Date | null): { approved: boolean; label: string } {
  if (runStatus === "SUPERSEDED") return { approved: false, label: "REPLACED BY A LATER RUN, NOT FINAL" };
  if (!isRunFrom(runStatus, "APPROVED")) return { approved: false, label: "CALCULATED, NOT APPROVED" };
  return { approved: true, label: approvedAt ? `APPROVED on ${approvedAt.toISOString().slice(0, 10)}` : "APPROVED" };
}

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
const places2 = (n: number) => roundPlaces(n, 2);

/** One row per person per contract, summed in kobo; ordered by contract number then staff number, whatever order it was given. */
export function statementRows(allocations: readonly StatementAllocation[], status: string): StatementRow[] {
  const groups = new Map<string, StatementAllocation[]>();
  for (const x of allocations) {
    const k = `${x.contractId}|${x.employeeId}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const rows = [...groups.values()].map((g): StatementRow => {
    const first = g[0];
    return {
      contractNumber: first.contractNumber,
      contractName: first.contractName,
      clientName: first.clientName,
      employeeNumber: first.employeeNumber,
      employeeName: first.employeeName,
      days: places2(g.reduce((s, x) => s + Number(x.days ?? 0), 0)),
      gross: koboToNumber(sumKobo(g.map((x) => toKobo(x.gross)))),
      overtime: koboToNumber(sumKobo(g.map((x) => toKobo(x.overtime)))),
      net: koboToNumber(sumKobo(g.map((x) => toKobo(x.net)))),
      status,
    };
  });
  return rows.sort((p, q) => byNumber(p.contractNumber, q.contractNumber) || byNumber(p.employeeNumber, q.employeeNumber) || p.employeeName.localeCompare(q.employeeName));
}

/** Totals for the whole statement. A person who worked two contracts is one person. */
export function statementTotals(rows: readonly StatementRow[]) {
  return {
    people: new Set(rows.map((r) => r.employeeNumber)).size,
    rows: rows.length,
    days: places2(rows.reduce((s, r) => s + r.days, 0)),
    gross: koboToNumber(sumKobo(rows.map((r) => toKobo(r.gross)))),
    overtime: koboToNumber(sumKobo(rows.map((r) => toKobo(r.overtime)))),
    net: koboToNumber(sumKobo(rows.map((r) => toKobo(r.net)))),
  };
}
