import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { billingWorld } from "../billing-fixture";
import { approveInvoice, createManualInvoice, discardDraft, getInvoice, listInvoices, setInvoiceApprovalRequired, submitInvoice, unbilledRuns } from "@/server/services/billing";
import { decideRate, installStandardTax, pendingRates } from "@/server/services/tax-engine";
import { checkLedgerIntegrity } from "@/server/services/ledger-integrity";
import { periodFor, transitionPeriod } from "@/server/services/periods";

/**
 * E3c: an invoice made by hand, not from a payroll run. It goes through the same steps, the same billing rule and tax engine, and the same
 * posting as an invoice generated from a payroll: draft, submitted, approved by someone else, posted.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const findings = async (orgId: string) => (await checkLedgerIntegrity(orgId)).findings.filter((f) => f.check !== "PAYROLL_UNPOSTED"); // the fixture's locked runs have no payroll journals

async function world(required = true) {
  const w = await billingWorld();
  const fin = w.t.ctx("FINANCE", null, 1);
  const boss = w.t.ctx("COMPANY_ADMIN", null, 1);
  const boss2 = w.t.ctx("COMPANY_ADMIN", null, 2);
  if (required) await setInvoiceApprovalRequired(boss, true);
  const run = await w.newRun(2026, 8);
  const { clientId, contractId } = await w.addCharge(run, 4_000_000); // a client and a contract to bill (its payroll invoice is never made here)
  const input = (over: Record<string, unknown> = {}) => ({
    contractId,
    invoiceDate: "2026-10-15",
    billingMonth: "2026-10",
    reason: "Recruitment fee for three guards placed in October",
    lines: [{ description: "Recruitment fee, three guards", quantity: 3, rate: 33_333.33 }],
    vatPct: 7.5,
    ...over,
  });
  const journalsFor = (id: string) => db.journalEntry.count({ where: { organizationId: w.t.org.id, sourceType: "CLIENT_INVOICE", sourceId: id } });
  return { ...w, fin, boss, boss2, run, clientId, contractId, input, journalsFor };
}

describe("a manual invoice, where approval is required", () => {
  it("is a draft with no payroll run, worked out in exact kobo, split direct and indirect, VAT on the indirect charge only", async () => {
    const { t, fin, contractId, clientId, input, journalsFor } = await world();
    const inv = await createManualInvoice(fin, input() as never);
    expect(inv.status).toBe("DRAFT");
    expect(inv.invoiceNumber).toMatch(/^DRAFT-[A-Z0-9]+$/);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id }, include: { lines: true } });
    expect([row.source, row.runId, row.periodId, row.clientId]).toEqual(["MANUAL", null, null, clientId]);
    expect(row.billingMonth?.toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(row.invoiceDate.toISOString().slice(0, 10)).toBe("2026-10-15");
    expect(row.dueDate.toISOString().slice(0, 10)).toBe("2026-11-14"); // the usual 30 days
    expect(num(row.subtotal)).toBe(99_999.99); // 3 x 33,333.33
    expect(num(row.totalDirectCharge)).toBe(89_999.99); // 90%
    expect(num(row.totalIndirectCharge)).toBe(10_000); // the rest, so the two always add to the subtotal
    expect(num(row.vatAmount)).toBe(750); // 7.5% of the indirect charge only
    expect(num(row.totalAmount)).toBe(100_749.99); // invoice value plus VAT
    expect(row.lines).toHaveLength(1);
    expect([row.lines[0].description, row.lines[0].headcount, num(row.lines[0].rate), num(row.lines[0].amount), row.lines[0].contractId]).toEqual(["Recruitment fee, three guards", 3, 33_333.33, 99_999.99, contractId]);
    expect(await journalsFor(inv.id)).toBe(0); // a draft is not in the ledger
    expect(await db.taxTransaction.count({ where: { invoiceId: inv.id } })).toBe(0);
    expect(t.org.id).toBe(row.organizationId);
  });

  it("is submitted, then approved by an approver, and only then numbered, posted and recorded for tax", async () => {
    const { t, fin, boss, input, journalsFor } = await world();
    const inv = await createManualInvoice(fin, input() as never);
    await submitInvoice(fin, inv.id);
    await expect(approveInvoice(fin, inv.id)).rejects.toThrow(/permission/i); // Finance prepares, an approver decides
    const posted = await approveInvoice(boss, inv.id);
    expect(posted.status).toBe("ISSUED");
    expect(posted.invoiceNumber).toMatch(/^INV-/);
    expect(await journalsFor(inv.id)).toBe(1);
    expect(await db.taxTransaction.count({ where: { invoiceId: inv.id } })).toBeGreaterThan(0);
    const lines = await db.journalLine.aggregate({ where: { journal: { organizationId: t.org.id, sourceType: "CLIENT_INVOICE", sourceId: inv.id } }, _sum: { debit: true, credit: true } });
    expect(num(lines._sum.debit)).toBe(100_749.99);
    expect(num(lines._sum.credit)).toBe(100_749.99);
    expect(await findings(t.org.id)).toEqual([]);
  });

  it("cannot be approved by the person who made it, even an approver, but can by another approver", async () => {
    const { boss, boss2, input } = await world();
    const inv = await createManualInvoice(boss, input() as never);
    await submitInvoice(boss, inv.id);
    await expect(approveInvoice(boss, inv.id)).rejects.toThrow(/You generated or submitted this invoice/);
    expect((await approveInvoice(boss2, inv.id)).status).toBe("ISSUED");
  });

  it("cannot be approved by the person who made it even when someone else submitted it", async () => {
    const { boss, boss2, input } = await world();
    const inv = await createManualInvoice(boss, input() as never);
    expect((await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } })).generatedByUserId).toBe(boss.userId); // the maker is recorded
    await submitInvoice(boss2, inv.id); // a different person submits, so only the recorded maker stands in the way
    await expect(approveInvoice(boss, inv.id)).rejects.toThrow(/You generated or submitted this invoice/);
    expect(await db.clientInvoice.count({ where: { id: inv.id, status: "SUBMITTED" } })).toBe(1);
  });

  it("adds several lines in whole kobo, with no floating-point drift", async () => {
    const { fin, input } = await world();
    const inv = await createManualInvoice(fin, input({ vatPct: 0, lines: [{ description: "First", quantity: 1, rate: 0.1 }, { description: "Second", quantity: 1, rate: 0.2 }, { description: "Third", quantity: 7, rate: 14_285.71 }] }) as never);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(num(row.subtotal)).toBe(100_000.27); // 0.10 + 0.20 + 7 x 14,285.71 (99,999.97)
    expect(num(row.totalAmount)).toBe(100_000.27);
  });
});

describe("a manual invoice, where approval is not required", () => {
  it("posts at once, like a payroll invoice does, and the ledger check stays clean", async () => {
    const { t, fin, input, journalsFor } = await world(false);
    const inv = await createManualInvoice(fin, input() as never);
    expect(inv.status).toBe("ISSUED");
    expect(inv.invoiceNumber).toMatch(/^INV-/);
    expect(await journalsFor(inv.id)).toBe(1);
    expect(await findings(t.org.id)).toEqual([]);
  });

  it("is refused, and nothing is kept, when the accounting period of the invoice date is closed", async () => {
    const { t, fin, boss, input } = await world(false);
    const p = await periodFor(db, t.org.id, day("2026-10-15"));
    await transitionPeriod(fin, p.id, "SOFT_CLOSE");
    await transitionPeriod(boss, p.id, "CLOSE");
    const before = await db.clientInvoice.count({ where: { organizationId: t.org.id } });
    await expect(createManualInvoice(fin, input() as never)).rejects.toThrow(/is closed|soft closed|locked/i);
    expect(await db.clientInvoice.count({ where: { organizationId: t.org.id } })).toBe(before);
  });
});

describe("a manual invoice and the tax engine", () => {
  it("takes VAT and the expected withholding from the tax codes in force when no rate is typed, exactly as a payroll invoice does", async () => {
    const { fin, boss, input } = await world();
    await installStandardTax(fin);
    for (const r of await pendingRates(fin)) await decideRate(boss, r.id, true);
    const inv = await createManualInvoice(fin, input({ vatPct: undefined }) as never);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(num(row.vatPct)).toBe(7.5);
    expect(num(row.vatAmount)).toBe(750);
    expect(num(row.whtAmount)).toBe(5_000); // 5% of the invoice value (99,999.99, rounded to the kobo): expected withholding, not deducted from the total
    expect(num(row.totalAmount)).toBe(100_749.99);
  });

  it("refuses, with the tax engine's own wording, when a rate is needed and none is in force", async () => {
    const { fin, boss, input, t } = await world();
    await installStandardTax(fin); // rates are pending until a second person approves them
    void boss;
    await expect(createManualInvoice(fin, input({ vatPct: undefined }) as never)).rejects.toThrow(/No VAT rate is in force/);
    expect(await db.clientInvoice.count({ where: { organizationId: t.org.id } })).toBe(0);
  });
});

describe("a manual invoice: what is refused", () => {
  const bad: Array<[string, Record<string, unknown>, RegExp]> = [
    ["no lines", { lines: [] }, /at least one line/i],
    ["a blank description", { lines: [{ description: "   ", quantity: 1, rate: 10 }] }, /describe/i],
    ["a quantity that is not a whole number", { lines: [{ description: "x", quantity: 1.5, rate: 10 }] }, /whole number/i],
    ["a quantity of zero", { lines: [{ description: "x", quantity: 0, rate: 10 }] }, /whole number|at least 1/i],
    ["a rate of zero", { lines: [{ description: "x", quantity: 1, rate: 0 }] }, /more than zero/i],
    ["a negative rate", { lines: [{ description: "x", quantity: 1, rate: -5 }] }, /more than zero/i],
    ["a rate with fractions of a kobo", { lines: [{ description: "x", quantity: 1, rate: 100.005 }] }, /naira and kobo/i],
    ["no reason", { reason: "  " }, /say why/i],
    ["a reason that is too short", { reason: "fee" }, /say why/i],
    ["an invoice date that is not a date", { invoiceDate: "15/10/2026" }, /invoice date/i],
    ["a billing month that is not a month", { billingMonth: "October" }, /billing month/i],
    ["a typed VAT rate over 100", { vatPct: 150 }, /VAT/i],
  ];
  for (const [what, over, message] of bad) {
    it(`refuses ${what}, and keeps nothing`, async () => {
      const { t, fin, input } = await world();
      await expect(createManualInvoice(fin, input(over) as never)).rejects.toThrow(message);
      expect(await db.clientInvoice.count({ where: { organizationId: t.org.id } })).toBe(0);
    });
  }

  it("refuses someone without the right to manage payments", async () => {
    const { t, input } = await world();
    await expect(createManualInvoice(t.ctx("EMPLOYEE", null, 1), input() as never)).rejects.toThrow();
    expect(await db.clientInvoice.count({ where: { organizationId: t.org.id } })).toBe(0);
  });

  it("will not bill another company's contract", async () => {
    const mine = await world();
    const theirs = await world();
    await expect(createManualInvoice(mine.fin, mine.input({ contractId: theirs.contractId }) as never)).rejects.toThrow(/contract not found/i);
    expect(await db.clientInvoice.count({ where: { organizationId: mine.t.org.id } })).toBe(0);
    expect(await db.clientInvoice.count({ where: { organizationId: theirs.t.org.id } })).toBe(0);
  });
});

describe("a manual invoice: records and lists", () => {
  it("writes one audit row with the reason, ids and totals, and never the text of a line", async () => {
    const { t, fin, input } = await world();
    const inv = await createManualInvoice(fin, input({ lines: [{ description: "Confidential retainer for Mr Example", quantity: 1, rate: 50_000 }] }) as never);
    const rows = await db.auditLog.findMany({ where: { organizationId: t.org.id, action: "CLIENT_INVOICE_MANUAL_CREATE", entityId: inv.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe("Recruitment fee for three guards placed in October");
    const body = JSON.stringify(rows[0].newValue);
    expect(body).toContain("MANUAL");
    expect(body).not.toContain("Confidential");
    expect(body).not.toContain("Mr Example");
  });

  it("appears in the invoice list and opens with no run and no period, is not a payroll run waiting to be invoiced, and a draft can be discarded", async () => {
    const { fin, run, input } = await world();
    const inv = await createManualInvoice(fin, input() as never);
    const listed = (await listInvoices(fin)).find((i) => i.id === inv.id);
    expect(listed?.source).toBe("MANUAL");
    expect(listed?.run).toBeNull();
    const opened = await getInvoice(fin, inv.id);
    expect(opened?.period).toBeNull();
    expect(opened?.lines).toHaveLength(1);
    expect((await unbilledRuns(fin)).map((r) => r.id)).toContain(run.id); // the payroll run is still waiting to be invoiced: a manual invoice neither uses nor hides it
    await discardDraft(fin, inv.id, "Entered for the wrong client");
    expect(await db.clientInvoice.count({ where: { id: inv.id } })).toBe(0);
  });
});
