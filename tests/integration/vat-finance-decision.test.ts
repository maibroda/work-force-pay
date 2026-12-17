import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num, round2 } from "@/lib/money";
import { billingWorld } from "../billing-fixture";
import { generateInvoices } from "@/server/services/billing";
import { decideRate, proposeRate, resolveTax, saveTaxCode } from "@/server/services/tax-engine";

/**
 * VAT is a Finance decision alone (founder, 2026-12-17; docs/plans/vat-finance-decision.md). A Finance person may propose AND approve a VAT rate; the administrator keeps the right to approve as a second route
 * (and still cannot approve a rate they proposed themselves); withholding tax stays at two people; nobody else may approve. A rate approved by the person who proposed it is flagged in the audit trail.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const w = await billingWorld();
  const fin = w.t.ctx("FINANCE", null, 1);
  const fin2 = w.t.ctx("FINANCE", null, 2);
  const boss = w.t.ctx("COMPANY_ADMIN", null, 1);
  const code = (type: "VAT" | "WHT", name: string) => saveTaxCode(fin, null, { code: name, name, type, accountCode: type === "VAT" ? "2190" : "1220" } as never);
  return { ...w, fin, fin2, boss, code };
}
const approvals = (orgId: string, entityId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "TAX_RATE_APPROVE", entityId } });

describe("a Finance person can propose and approve a VAT rate alone", () => {
  it("puts the rate in force, records both steps as the same person, and flags it in the audit trail", async () => {
    const w = await world();
    const vat = await w.code("VAT", "VAT-STD");
    const rate = await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    const done = await decideRate(w.fin, rate.id, true);
    expect(done.status).toBe("APPROVED");
    expect(done.requestedByUserId).toBe(w.fin.userId);
    expect(done.decidedByUserId).toBe(w.fin.userId);
    expect((await resolveTax(db, w.t.org.id, "VAT", day("2026-08-31"))).ratePct).toBe(7.5);
    const rows = await approvals(w.t.org.id, rate.id);
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows[0])).toContain('"proposerApproved":true');
  });

  it("is then charged on a client invoice: 7.5% on the indirect charge, added to the invoice value", async () => {
    const w = await world();
    const vat = await w.code("VAT", "VAT-STD");
    await decideRate(w.fin, (await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" })).id, true);
    await w.addCharge(await w.newRun(2026, 6), 4_000_000);
    const [inv] = await generateInvoices(w.fin, (await db.payrollRun.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).id, { whtPct: 0 });
    expect(num(inv.vatPct)).toBe(7.5);
    expect(num(inv.vatAmount)).toBe(round2(num(inv.totalIndirectCharge) * 0.075));
    expect(num(inv.totalAmount)).toBe(round2(num(inv.subtotal) + num(inv.vatAmount)));
  });

  it("a rate approved by a different person is not flagged", async () => {
    const w = await world();
    const vat = await w.code("VAT", "VAT-STD");
    const rate = await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    await decideRate(w.fin2, rate.id, true);
    expect(JSON.stringify((await approvals(w.t.org.id, rate.id))[0])).not.toContain('"proposerApproved":true');
  });

  it("a Finance person can also turn down their own VAT proposal, with a reason", async () => {
    const w = await world();
    const vat = await w.code("VAT", "VAT-STD");
    const rate = await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    await expect(decideRate(w.fin, rate.id, false)).rejects.toThrow(/say why/i);
    expect((await decideRate(w.fin, rate.id, false, "Entered in error")).status).toBe("REJECTED");
  });
});

describe("what stays as it was", () => {
  it("withholding tax still needs a second person: the proposer cannot approve it, another Finance person (or the administrator) can", async () => {
    const w = await world();
    const wht = await w.code("WHT", "WHT-SERV");
    const r1 = await proposeRate(w.fin, wht.id, { ratePct: 5, effectiveFrom: "2020-01-01", reason: "Withholding rate on services" });
    await expect(decideRate(w.fin, r1.id, true)).rejects.toThrow(/you proposed this rate/i);
    await expect(decideRate(w.fin, r1.id, false, "Withdrawn by me")).rejects.toThrow(/you proposed this rate/i);
    await decideRate(w.fin2, r1.id, true);
    const wht2 = await w.code("WHT", "WHT-B");
    const r2 = await proposeRate(w.fin, wht2.id, { ratePct: 10, effectiveFrom: "2020-01-01", reason: "Another withholding rate" });
    expect((await decideRate(w.boss, r2.id, true)).status).toBe("APPROVED"); // the administrator keeps the second route
  });

  it("the administrator may approve a VAT rate Finance proposed, but never one they proposed themselves", async () => {
    const w = await world();
    const a = await w.code("VAT", "VAT-A");
    const ra = await proposeRate(w.fin, a.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    expect((await decideRate(w.boss, ra.id, true)).status).toBe("APPROVED");
    const b = await w.code("VAT", "VAT-B");
    const rb = await proposeRate(w.boss, b.id, { ratePct: 9, effectiveFrom: "2028-01-01", reason: "Budget notice" });
    await expect(decideRate(w.boss, rb.id, true)).rejects.toThrow(/you proposed this rate/i); // the lifting is for Finance only
  });

  it("nobody outside Finance and the administrator may approve a tax rate", async () => {
    const w = await world();
    const vat = await w.code("VAT", "VAT-STD");
    const rate = await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    for (const role of ["HR_ADMIN", "PAYROLL_ADMIN", "OPERATIONS", "AUDITOR", "SUPERVISOR", "EMPLOYEE"] as const) await expect(decideRate(w.t.ctx(role, null, 1), rate.id, true), role).rejects.toThrow(/permission/i);
    expect((await db.taxRate.findUniqueOrThrow({ where: { id: rate.id } })).status).toBe("PENDING"); // the refusals changed nothing
  });

  it("a Finance person of another company cannot decide this company's rate", async () => {
    const w = await world();
    const other = await world();
    const vat = await w.code("VAT", "VAT-STD");
    const rate = await proposeRate(w.fin, vat.id, { ratePct: 7.5, effectiveFrom: "2020-02-01", reason: "Standard VAT rate confirmed by the founder" });
    await expect(decideRate(other.fin, rate.id, true)).rejects.toThrow(/rate not found/i);
    expect((await db.taxRate.findUniqueOrThrow({ where: { id: rate.id } })).status).toBe("PENDING");
  });
});
