import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { billingWorld } from "../billing-fixture";
import { uid } from "../helpers";
import { setContractInvoiceBasis } from "@/server/services/clients";
import { generateInvoices, proformaForRun } from "@/server/services/billing";

/**
 * E3b-2a: a contract can be switched to be invoiced from locked attendance, and payroll invoices (and the proforma) then leave it out, so a month is never billed twice.
 * Invented company and figures throughout.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

// another test counts every contract in the shared test database and expects none on attendance (the migration changed no behaviour), so these companies put theirs back at the end
const used: string[] = [];
afterAll(async () => {
  await db.contract.updateMany({ where: { organizationId: { in: used } }, data: { invoiceBasis: "PAYROLL_LOCKED" } });
});

async function world() {
  const w = await billingWorld();
  used.push(w.t.org.id);
  const fin = w.t.ctx("FINANCE", null, 1);
  const boss = w.t.ctx("COMPANY_ADMIN", null, 1);
  const run = await w.newRun(2026, 6);
  const first = await w.addCharge(run, 4_000_000); // client with its first contract
  // a second contract of the same client, with its own charge on the same run
  const second = await db.contract.create({ data: { organizationId: w.t.org.id, clientId: first.clientId, contractNumber: `K${uid()}`, name: `Second ${uid()}`, startDate: day("2025-01-01") } });
  await w.addCharge(run, 1_000_000, { clientId: first.clientId, contractId: second.id });
  return { ...w, fin, boss, run, clientId: first.clientId, first: first.contractId, second: second.id };
}
const why = "Agreed with the client: bill from the signed attendance sheets";

describe("switching a contract's invoice basis", () => {
  it("changes the basis, keeps the history in the audit trail (ids, old and new basis, reason), and does nothing when the basis is already that", async () => {
    const w = await world();
    const c = await setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: why });
    expect(c.invoiceBasis).toBe("ATTENDANCE_LOCKED");
    expect((await db.contract.findUniqueOrThrow({ where: { id: w.first } })).invoiceBasis).toBe("PAYROLL_LOCKED"); // the other contract is untouched
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "CONTRACT_INVOICE_BASIS_CHANGE", entityId: w.second } });
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows[0])).toContain("ATTENDANCE_LOCKED");
    expect(JSON.stringify(rows[0])).toContain(why);
    await setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: why });
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "CONTRACT_INVOICE_BASIS_CHANGE", entityId: w.second } })).toBe(1);
    await setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "PAYROLL_LOCKED", reason: "Client went back to the payroll basis" });
    expect((await db.contract.findUniqueOrThrow({ where: { id: w.second } })).invoiceBasis).toBe("PAYROLL_LOCKED");
  });

  it("holds to the rules: a reason of at least ten characters, a known basis, a contract of this company, and the right to manage clients", async () => {
    const w = await world();
    const other = await world();
    await expect(setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: "short" })).rejects.toThrow(/reason/i);
    await expect(setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "SOMETHING" as never, reason: why })).rejects.toThrow(/basis/i);
    await expect(setContractInvoiceBasis(w.boss, { contractId: "nope", basis: "ATTENDANCE_LOCKED", reason: why })).rejects.toThrow(/contract not found/i);
    await expect(setContractInvoiceBasis(w.boss, { contractId: other.second, basis: "ATTENDANCE_LOCKED", reason: why })).rejects.toThrow(/contract not found/i); // another company's
    for (const role of ["AUDITOR", "EMPLOYEE"] as const) await expect(setContractInvoiceBasis(w.t.ctx(role, null, 1), { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: why }), role).rejects.toThrow(/permission/i);
    expect((await db.contract.findUniqueOrThrow({ where: { id: other.second } })).invoiceBasis).toBe("PAYROLL_LOCKED");
    expect((await db.contract.findUniqueOrThrow({ where: { id: w.second } })).invoiceBasis).toBe("PAYROLL_LOCKED"); // nothing was changed by the refusals
  });
});

describe("payroll invoices and the proforma leave out a contract invoiced on attendance", () => {
  it("bills only the other contract of the client, and the invoice figure is that contract's alone", async () => {
    const w = await world();
    await setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: why });
    const proforma = await proformaForRun(w.fin, w.run.id, { vatPct: 0, whtPct: 0 });
    expect(proforma.plans.length).toBe(1);
    expect(proforma.plans[0].lines.every((l) => l.contractId === w.first)).toBe(true);
    const [inv] = await generateInvoices(w.fin, w.run.id, { vatPct: 0, whtPct: 0 });
    const lines = await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id } });
    expect(lines.map((l) => l.contractId)).toEqual([w.first]);
    expect(num(inv.subtotal)).toBe(num(proforma.plans[0].subtotal));
    expect(num(inv.subtotal)).toBeLessThan(5_000_000); // the second contract's charge is not in it
  });

  it("with nothing else to bill, says so in plain words and saves no invoice", async () => {
    const w = await world();
    await setContractInvoiceBasis(w.boss, { contractId: w.first, basis: "ATTENDANCE_LOCKED", reason: why });
    await setContractInvoiceBasis(w.boss, { contractId: w.second, basis: "ATTENDANCE_LOCKED", reason: why });
    await expect(generateInvoices(w.fin, w.run.id)).rejects.toThrow(/locked attendance/i);
    await expect(proformaForRun(w.fin, w.run.id)).rejects.toThrow(/locked attendance/i);
    expect(await db.clientInvoice.count({ where: { organizationId: w.t.org.id } })).toBe(0);
  });

  it("an unchanged contract is billed exactly as before (the default basis)", async () => {
    const w = await world();
    const [inv] = await generateInvoices(w.fin, w.run.id, { vatPct: 0, whtPct: 0 });
    const lines = await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id } });
    expect(new Set(lines.map((l) => l.contractId))).toEqual(new Set([w.first, w.second]));
  });

  const withAttendanceInvoice = async (cancelled: boolean) => {
    const w = await world();
    // an attendance invoice for June 2026 for the second contract: take a real one made from another run and stand it on its own
    const spare = await w.newRun(2026, 9);
    await w.addCharge(spare, 1_000_000, { clientId: w.clientId, contractId: w.second });
    const [att] = await generateInvoices(w.fin, spare.id, { vatPct: 0, whtPct: 0 });
    await db.$transaction([
      db.$queryRaw`SELECT set_config('wfp.allow_ledger_reset', 'on', true)`,
      db.$executeRaw`UPDATE "ClientInvoice" SET "runId" = NULL, "periodId" = NULL, "source" = 'ATTENDANCE'::"InvoiceSource", "billingMonth" = '2026-06-01'::date WHERE id = ${att.id}`,
    ]);
    if (cancelled) await db.$transaction([db.$queryRaw`SELECT set_config('wfp.allow_ledger_reset', 'on', true)`, db.$executeRaw`UPDATE "ClientInvoice" SET "status" = 'CANCELLED'::"InvoiceStatus" WHERE id = ${att.id}`]);
    const [inv] = await generateInvoices(w.fin, w.run.id, { vatPct: 0, whtPct: 0 });
    return { w, lines: await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id } }) };
  };
  it("also leaves out a contract that an attendance invoice already bills for that month (switched back after an attendance invoice)", async () => {
    const { w, lines } = await withAttendanceInvoice(false);
    expect(lines.map((l) => l.contractId)).toEqual([w.first]); // June of the second contract is already billed from attendance
  });
  it("but bills it again once that attendance invoice is cancelled", async () => {
    const { w, lines } = await withAttendanceInvoice(true);
    expect(new Set(lines.map((l) => l.contractId))).toEqual(new Set([w.first, w.second]));
  });
});
