import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { billingWorld } from "../billing-fixture";
import { buildReport, REPORT_TYPES } from "@/server/report-registry";
import { toCsv } from "@/server/services/reports";
import { isSensitiveReport } from "@/lib/sensitive-access";
import { isolatedOrg } from "../helpers";

/**
 * THE PERSONNEL EARNINGS AND PAYMENT STATEMENT (docs/plans/phase-e-invoicing.md, E1). Every test runs in its OWN company with invented people and figures.
 * It is read from the allocations the payroll calculated, and marked CALCULATED, NOT APPROVED until the payroll is approved.
 */
const TYPE = "personnel-earnings" as const;

async function world() {
  const w = await billingWorld();
  const fin = w.t.ctx("FINANCE", null, 1);
  const hr = w.t.ctx("HR_ADMIN", null, 1);
  const run = await w.newRun(2026, 8);
  return { ...w, fin, hr, run, orgId: w.t.org.id };
}
/** Sets an allocation's figures exactly (the fixture's defaults are not the point of these tests). */
const setFigures = (runId: string, contractId: string, f: { days: number; gross: number; overtime: number; net: number }) =>
  db.payrollAllocation.updateMany({ where: { runId, contractId }, data: { days: f.days, grossAmount: f.gross, overtimeAmount: f.overtime, netAmount: f.net } });
const report = async (ctx: Parameters<typeof buildReport>[0], runId: string, extra: Record<string, string> = {}) => (await buildReport(ctx, TYPE, { runId, ...extra }))!;

describe("the registered report", () => {
  it("is one of the report types, so the page and the export route serve it", () => {
    expect(REPORT_TYPES).toContain(TYPE);
  });
});

describe("the figures", () => {
  it("shows each person on each contract with the days, gross, overtime and net the payroll calculated, and exact totals", async () => {
    const w = await world();
    const one = await w.addCharge(w.run, 1_000_000);
    const two = await w.addCharge(w.run, 2_000_000);
    await setFigures(w.run.id, one.contractId, { days: 26.5, gross: 133_333.33, overtime: 1_000.1, net: 120_000.01 });
    await setFigures(w.run.id, two.contractId, { days: 30, gross: 66_666.67, overtime: 0.2, net: 60_000.02 });
    const r = await report(w.fin, w.run.id);
    expect(r.rows).toHaveLength(2);
    const by = Object.fromEntries(r.rows.map((x) => [x.contractNumber as string, x]));
    const k1 = (await db.contract.findUniqueOrThrow({ where: { id: one.contractId } })).contractNumber;
    const k2 = (await db.contract.findUniqueOrThrow({ where: { id: two.contractId } })).contractNumber;
    expect(by[k1]).toMatchObject({ days: 26.5, gross: 133_333.33, overtime: 1_000.1, net: 120_000.01 });
    expect(by[k2]).toMatchObject({ days: 30, gross: 66_666.67, overtime: 0.2, net: 60_000.02 });
    expect(r.totals).toMatchObject({ gross: 200_000, overtime: 1_000.3, net: 180_000.03, days: 56.5 }); // 133,333.33 + 66,666.67 is exactly 200,000.00
  });

  it("adds one person's allocations on one contract (two sites) into one row", async () => {
    const w = await world();
    const c = await w.addCharge(w.run, 1_000_000);
    const first = await db.payrollAllocation.findFirstOrThrow({ where: { runId: w.run.id, contractId: c.contractId } });
    await db.payrollAllocation.create({ data: { ...omitId(first), days: 5, grossAmount: 20_000, overtimeAmount: 0, netAmount: 18_000 } });
    await db.payrollAllocation.update({ where: { id: first.id }, data: { days: 25, grossAmount: 80_000, overtimeAmount: 0, netAmount: 72_000 } });
    const r = await report(w.fin, w.run.id);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ days: 30, gross: 100_000, net: 90_000 });
  });

  it("leaves out pay not allocated to any contract (head office), and filters by client", async () => {
    const w = await world();
    const a = await w.addCharge(w.run, 1_000_000);
    const b = await w.addCharge(w.run, 2_000_000);
    const headOffice = await db.payrollAllocation.findFirstOrThrow({ where: { runId: w.run.id, contractId: b.contractId } });
    await db.payrollAllocation.create({ data: { ...omitId(headOffice), contractId: null, clientId: null } });
    expect((await report(w.fin, w.run.id)).rows).toHaveLength(2); // the head-office allocation is not on a contract
    const filtered = await report(w.fin, w.run.id, { clientId: a.clientId });
    expect(filtered.rows).toHaveLength(1);
    expect(filtered.rows[0].clientName).toBe((await db.client.findUniqueOrThrow({ where: { id: a.clientId } })).name);
  });
});

/** A copy of an existing row to be created as a new one (the database gives it its own id). */
function omitId<T extends { id: string }>(x: T): Omit<T, "id"> {
  const { id: _id, ...rest } = x;
  void _id;
  return rest;
}

describe("CALCULATED, NOT APPROVED", () => {
  it("says so on the title and on every row until the payroll is approved, and APPROVED with the date after", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    for (const status of ["CALCULATED", "REVIEWED", "PENDING_APPROVAL"] as const) {
      await db.payrollRun.update({ where: { id: w.run.id }, data: { status } });
      const r = await report(w.fin, w.run.id);
      expect(r.title).toContain("CALCULATED, NOT APPROVED");
      expect(r.rows.every((x) => x.status === "CALCULATED, NOT APPROVED")).toBe(true);
    }
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "APPROVED", approvedAt: new Date("2026-08-31T09:00:00Z"), approvedBy: "Fin One", approvedByUserId: w.fin.userId } });
    const r = await report(w.fin, w.run.id);
    expect(r.title).toContain("APPROVED on 2026-08-31");
    expect(r.title).not.toContain("NOT APPROVED");
    expect(r.rows.every((x) => x.status === "APPROVED on 2026-08-31")).toBe(true);
  });

  it("carries the status into a CSV copy, and never says paid", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "CALCULATED" } });
    const r = await report(w.fin, w.run.id);
    const csv = toCsv(r.rows.map(({ _total, ...x }) => (void _total, x)), r.columns);
    expect(csv).toContain("CALCULATED, NOT APPROVED");
    expect(csv.toLowerCase()).not.toContain("paid");
  });
});

describe("who may see it, and what it carries", () => {
  it("is open to a person who may view payroll, and refused to one who may not", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    expect((await report(w.hr, w.run.id)).rows).toHaveLength(1);
    await expect(buildReport((await isolatedOrg()).ctx("EMPLOYEE", null, 1), TYPE, {})).rejects.toThrow();
  });

  it("never names a run of another company", async () => {
    const mine = await world();
    const other = await world();
    await other.addCharge(other.run, 1_000_000);
    await expect(buildReport(mine.fin, TYPE, { runId: other.run.id })).rejects.toThrow(/not found/i);
    expect((await report(other.fin, other.run.id)).rows).toHaveLength(1);
  });

  it("has fixed columns: no bank, tax or ID number, no employer cost, no client billing; and is not a sensitive report", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    const r = await report(w.fin, w.run.id);
    expect(r.columns.map((c) => c.key)).toEqual(["contractNumber", "contractName", "clientName", "employeeNumber", "employeeName", "days", "gross", "overtime", "net", "status"]);
    expect(isSensitiveReport(r.columns)).toBe(false);
    for (const row of r.rows) for (const k of ["bankAccount", "accountNumber", "taxId", "nin", "bvn", "employerCost", "employerPension", "clientBilling", "managementShare"]) expect(row).not.toHaveProperty(k);
  });

  it("writes nothing, and gives the same statement twice", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    const counts = async () => ({
      runs: await db.payrollRun.count({ where: { organizationId: w.orgId } }),
      allocations: await db.payrollAllocation.count({ where: { organizationId: w.orgId } }),
      records: await db.payrollRecord.count({ where: { organizationId: w.orgId } }),
      audit: await db.auditLog.count({ where: { organizationId: w.orgId } }),
    });
    const before = await counts();
    const first = await report(w.fin, w.run.id);
    const second = await report(w.fin, w.run.id);
    expect(await counts()).toEqual(before);
    expect(second.rows).toEqual(first.rows);
  });
});
