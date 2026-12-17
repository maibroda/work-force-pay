import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { billingWorld } from "../billing-fixture";
import { generateInvoices } from "@/server/services/billing";
import { invoiceReadiness } from "@/server/services/invoice-readiness";
import { decideRate, installStandardTax, pendingRates } from "@/server/services/tax-engine";
import { periodFor, transitionPeriod } from "@/server/services/periods";
import { waiveCheck } from "@/server/services/period-close";
import { isolatedOrg } from "../helpers";

/**
 * INVOICE READINESS (docs/plans/phase-e-invoicing.md, E2). Every test runs in its OWN company with invented data. The panel asks the same planner and the same
 * posting engine that Generate and Approve use, so it must say what they would say, in their words, and it must write nothing.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const w = await billingWorld();
  const fin = w.t.ctx("FINANCE", null, 1);
  const boss = w.t.ctx("COMPANY_ADMIN", null, 1);
  const hr = w.t.ctx("HR_ADMIN", null, 1);
  const run = await w.newRun(2026, 8);
  return { ...w, fin, boss, hr, run, orgId: w.t.org.id };
}
const only = async (ctx: Parameters<typeof invoiceReadiness>[0], runId: string) => (await invoiceReadiness(ctx)).runs.find((r) => r.runId === runId)!;

describe("a locked payroll with billable charges", () => {
  it("is ready when nothing would stop Generate, and Generate then succeeds", async () => {
    const w = await world();
    await w.addCharge(w.run, 4_000_000);
    const r = await only(w.fin, w.run.id);
    expect(r).toMatchObject({ state: "READY", reasons: [], clients: 1 });
    expect(await generateInvoices(w.fin, w.run.id, { vatPct: 7.5 })).toHaveLength(1);
  });

  it("with nothing billable is 'nothing to bill', which is not a fault", async () => {
    const w = await world(); // the run has no charge on it
    const r = await only(w.fin, w.run.id);
    expect(r.state).toBe("NOTHING_TO_BILL");
    expect(r.reasons.map((x) => x.kind)).toEqual(["NOTHING_TO_BILL"]);
    await expect(generateInvoices(w.fin, w.run.id)).rejects.toThrow(/No billable client charges/);
  });

  it("is blocked, in Generate's own words, when the VAT code has no approved rate; and ready again once a rate is approved", async () => {
    const w = await world();
    await w.addCharge(w.run, 4_000_000);
    await installStandardTax(w.fin); // codes exist, their proposed rates are not yet approved
    const r = await only(w.fin, w.run.id);
    expect(r.state).toBe("BLOCKED");
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toMatchObject({ kind: "TAX_RATE", fixHref: "/accounting/tax-codes" });
    expect(r.reasons[0].text).toMatch(/No VAT rate is in force on 2026-08-31 for VAT-STD/);
    const refused = await generateInvoices(w.fin, w.run.id).then(() => null, (e: Error) => e.message);
    expect(refused).toBe(r.reasons[0].text); // the same refusal, word for word

    const vat = (await pendingRates(w.fin)).find((x) => x.taxCode.code === "VAT-STD")!;
    await decideRate(w.boss, vat.id, true);
    const wht = (await pendingRates(w.fin)).find((x) => x.taxCode.code === "WHT-SERV");
    if (wht) await decideRate(w.boss, wht.id, true);
    expect((await only(w.fin, w.run.id)).state).toBe("READY");
  });

  it("is blocked, in the posting engine's own words, when the accounting period is closed", async () => {
    const w = await world();
    await w.addCharge(w.run, 4_000_000);
    const aug = await periodFor(db, w.orgId, day("2026-08-31"));
    await transitionPeriod(w.fin, aug.id, "SOFT_CLOSE");
    for (const check of ["PAYROLL_UNPOSTED", "PENDING_INVOICES"]) await waiveCheck(w.boss, aug.id, check, "Closing in a test to prove the panel sees it").catch(() => undefined);
    await transitionPeriod(w.boss, aug.id, "CLOSE");
    const r = await only(w.fin, w.run.id);
    expect(r.state).toBe("BLOCKED");
    expect(r.reasons[0]).toMatchObject({ kind: "PERIOD", fixHref: "/accounting/periods" });
    const refused = await generateInvoices(w.fin, w.run.id, { vatPct: 7.5 }).then(() => null, (e: Error) => e.message);
    expect(refused).toBe(r.reasons[0].text);
  });
});

describe("a payroll with several clients", () => {
  it("gives one reason for one refusal, not one per client, and counts every client it would invoice", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    await w.addCharge(w.run, 2_000_000);
    await w.addCharge(w.run, 3_000_000);
    expect(await only(w.fin, w.run.id)).toMatchObject({ state: "READY", clients: 3 });
    await installStandardTax(w.fin);
    const r = await only(w.fin, w.run.id);
    expect(r.clients).toBe(0); // the planner refused before any client was planned
    expect(r.reasons).toHaveLength(1);
    const aug = await periodFor(db, w.orgId, day("2026-08-31"));
    await transitionPeriod(w.fin, aug.id, "SOFT_CLOSE");
    for (const check of ["PAYROLL_UNPOSTED", "PENDING_INVOICES"]) await waiveCheck(w.boss, aug.id, check, "Closing in a test to prove the panel sees it").catch(() => undefined);
    await transitionPeriod(w.boss, aug.id, "CLOSE");
    const vat = (await pendingRates(w.fin)).find((x) => x.taxCode.code === "VAT-STD")!;
    await decideRate(w.boss, vat.id, true);
    const wht = (await pendingRates(w.fin)).find((x) => x.taxCode.code === "WHT-SERV");
    if (wht) await decideRate(w.boss, wht.id, true);
    const closed = await only(w.fin, w.run.id);
    expect(closed.clients).toBe(3);
    expect(closed.reasons.filter((x) => x.kind === "PERIOD")).toHaveLength(1); // three clients, the same closed period, one reason
  });
});

describe("which payrolls it looks at", () => {
  it("leaves out a payroll that is not locked yet and one that already has invoices", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    const draftRun = await db.payrollRun.create({ data: { organizationId: w.orgId, periodId: (await db.payrollPeriod.create({ data: { organizationId: w.orgId, name: "2026-09", year: 2026, month: 9, startDate: day("2026-09-01"), endDate: day("2026-09-30") } })).id, runNumber: 1, status: "CALCULATED" } });
    const invoiced = await w.newRun(2026, 10);
    await w.addCharge(invoiced, 1_000_000);
    await generateInvoices(w.fin, invoiced.id, { vatPct: 7.5 });
    const ids = (await invoiceReadiness(w.fin)).runs.map((r) => r.runId);
    expect(ids).toEqual([w.run.id]);
    expect(ids).not.toContain(draftRun.id);
    expect(ids).not.toContain(invoiced.id);
  });

  it("shows only the caller's own company", async () => {
    const mine = await world();
    const other = await world();
    await other.addCharge(other.run, 1_000_000);
    expect((await invoiceReadiness(mine.fin)).runs.map((r) => r.runId)).toEqual([mine.run.id]); // each world has its own (empty) locked run
    expect((await invoiceReadiness(other.fin)).runs.map((r) => r.runId)).toEqual([other.run.id]);
    expect((await only(other.fin, other.run.id)).state).toBe("READY");
  });
});

describe("who may ask, and what it never does", () => {
  it("is for people who manage payments only", async () => {
    const w = await world();
    await w.addCharge(w.run, 1_000_000);
    await expect(invoiceReadiness(w.hr)).rejects.toThrow();
    await expect(invoiceReadiness((await isolatedOrg()).ctx("EMPLOYEE", null, 1))).rejects.toThrow();
  });

  it("writes nothing, not even the fiscal year or accounting period the posting check may need", async () => {
    const w = await world();
    await w.addCharge(w.run, 4_000_000);
    const far = await w.newRun(2031, 3); // a year no fiscal year exists for yet
    await w.addCharge(far, 1_000_000);
    const counts = async () => ({
      invoices: await db.clientInvoice.count({ where: { organizationId: w.orgId } }),
      journals: await db.journalEntry.count({ where: { organizationId: w.orgId } }),
      fiscalYears: await db.fiscalYear.count({ where: { organizationId: w.orgId } }),
      periods: await db.accountingPeriod.count({ where: { organizationId: w.orgId } }),
      accounts: await db.glAccount.count({ where: { organizationId: w.orgId } }),
      taxTx: await db.taxTransaction.count({ where: { organizationId: w.orgId } }),
      audit: await db.auditLog.count({ where: { organizationId: w.orgId } }),
    });
    const before = await counts();
    const first = await invoiceReadiness(w.fin);
    const second = await invoiceReadiness(w.fin);
    expect(await counts()).toEqual(before);
    expect(second).toEqual(first);
    expect(first.runs).toHaveLength(2);
  });

  it("never carries a person's name or an amount", async () => {
    const w = await world();
    await w.addCharge(w.run, 4_000_000);
    await installStandardTax(w.fin);
    const text = JSON.stringify(await invoiceReadiness(w.fin));
    for (const leak of ["Guard", "4000000", "4,000,000"]) expect(text).not.toContain(leak);
  });
});
