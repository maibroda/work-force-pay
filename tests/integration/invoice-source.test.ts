import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { billingWorld } from "../billing-fixture";
import { discardDraft, generateInvoices, getInvoice, listInvoices } from "@/server/services/billing";
import { checkLedgerIntegrity } from "@/server/services/ledger-integrity";
import { openInvoicesFor, recordClientReceipt } from "@/server/services/receipts";
import { decideNote, raiseNote } from "@/server/services/client-notes";

/**
 * E3a: an invoice no longer has to come from a payroll run. Nothing can create such an invoice yet; these tests prove the database
 * rules and that everything downstream (list, page data, receipts, credit notes, the ledger check) copes with one. A no-run invoice is
 * made here by taking a normally generated and posted one and detaching it, so it carries real ledger postings.
 */
const findings = async (orgId: string) => (await checkLedgerIntegrity(orgId)).findings.filter((f) => f.check !== "PAYROLL_UNPOSTED"); // the fixture's locked runs have no payroll journals

async function world() {
  const w = await billingWorld();
  const fin = w.t.ctx("FINANCE", null, 1);
  const boss = w.t.ctx("COMPANY_ADMIN", null, 1);
  const first = await w.addCharge(await w.newRun(2026, 6), 4_000_000);
  await w.addCharge(await w.newRun(2026, 7), 4_000_000, first);
  await w.addCharge(await w.newRun(2026, 8), 4_000_000); // a second client, in the same company
  const runs = await db.payrollRun.findMany({ where: { organizationId: w.t.org.id }, orderBy: { period: { month: "asc" } } });
  for (const r of runs) await generateInvoices(fin, r.id, { vatPct: 0, whtPct: 0 });
  const [jun, jul, aug] = await db.clientInvoice.findMany({ where: { organizationId: w.t.org.id }, orderBy: { invoiceDate: "asc" } });
  /**
   * Runs one statement with the posted-invoice protection switched off for that transaction only (the same switch the test cleanup uses), so a test can
   * set up an invoice the real code does not make yet. Without it the protection trigger fires first, which is tested on its own below.
   */
  const unprotected = (stmt: ReturnType<typeof db.$executeRaw>) => db.$transaction([db.$queryRaw`SELECT set_config('wfp.allow_ledger_reset', 'on', true)`, stmt]);
  /** Make an invoice stand on its own, as a manual or attendance invoice would. */
  const detach = (id: string, source: "MANUAL" | "ATTENDANCE" = "MANUAL", month: string | null = null) =>
    unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "runId" = NULL, "periodId" = NULL, "source" = ${source}::"InvoiceSource", "billingMonth" = ${month}::date WHERE id = ${id}`);
  return { ...w, fin, boss, clientId: first.clientId, jun, jul, aug, detach, unprotected };
}

describe("invoice source: the database rules", () => {
  it("every invoice generated from a payroll run is a PAYROLL_RUN invoice and keeps its run and period", async () => {
    const { jun, jul } = await world();
    for (const i of [jun, jul]) {
      const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: i.id } });
      expect(row.source).toBe("PAYROLL_RUN");
      expect(row.runId).not.toBeNull();
      expect(row.periodId).not.toBeNull();
      expect(row.billingMonth).toBeNull();
    }
  });

  it("a payroll invoice can never lose its run or its period (the database check refuses, even with the posted-invoice protection off)", async () => {
    const { jun, unprotected } = await world();
    await expect(unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "runId" = NULL WHERE id = ${jun.id}`)).rejects.toThrow(/ClientInvoice_payroll_run_present|check constraint/i);
    await expect(unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "periodId" = NULL WHERE id = ${jun.id}`)).rejects.toThrow(/ClientInvoice_payroll_run_present|check constraint/i);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } });
    expect(row.runId).toBe(jun.runId); // unchanged
  });

  it("a posted invoice cannot be re-labelled, moved to another month or lose its run, even by SQL (the protection trigger now lists the new columns)", async () => {
    const { jun } = await world();
    for (const stmt of [
      db.$executeRaw`UPDATE "ClientInvoice" SET "source" = 'MANUAL' WHERE id = ${jun.id}`,
      db.$executeRaw`UPDATE "ClientInvoice" SET "billingMonth" = '2026-06-01'::date WHERE id = ${jun.id}`,
      db.$executeRaw`UPDATE "ClientInvoice" SET "runId" = NULL, "source" = 'MANUAL' WHERE id = ${jun.id}`,
    ])
      await expect(stmt).rejects.toThrow(/A posted invoice cannot be edited/);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } });
    expect(row.source).toBe("PAYROLL_RUN");
    expect(row.billingMonth).toBeNull();
    expect(row.runId).toBe(jun.runId);
  });

  it("a draft's source and month can still be changed (drafts are editable); once it is posted they are frozen", async () => {
    const { jun, unprotected } = await world();
    await unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "status" = 'DRAFT', "invoiceNumber" = 'DRAFT-EDITABLE01', "runId" = NULL, "periodId" = NULL, "source" = 'MANUAL' WHERE id = ${jun.id}`);
    await db.$executeRaw`UPDATE "ClientInvoice" SET "source" = 'ATTENDANCE', "billingMonth" = '2026-06-01'::date WHERE id = ${jun.id}`; // a draft: no switch needed
    let row = await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } });
    expect([row.source, row.billingMonth?.toISOString().slice(0, 10)]).toEqual(["ATTENDANCE", "2026-06-01"]);
    await db.$executeRaw`UPDATE "ClientInvoice" SET "status" = 'ISSUED', "invoiceNumber" = 'INV-EDITABLE01' WHERE id = ${jun.id}`; // posting it
    await expect(db.$executeRaw`UPDATE "ClientInvoice" SET "billingMonth" = '2026-07-01'::date WHERE id = ${jun.id}`).rejects.toThrow(/A posted invoice cannot be edited/);
    await expect(db.$executeRaw`UPDATE "ClientInvoice" SET "source" = 'MANUAL' WHERE id = ${jun.id}`).rejects.toThrow(/A posted invoice cannot be edited/);
    row = await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } });
    expect([row.source, row.billingMonth?.toISOString().slice(0, 10)]).toEqual(["ATTENDANCE", "2026-06-01"]);
  });

  it("an attendance invoice must say which month it bills", async () => {
    const { jun, detach } = await world();
    await expect(detach(jun.id, "ATTENDANCE", null)).rejects.toThrow(/ClientInvoice_attendance_month_present|check constraint/i);
    await detach(jun.id, "ATTENDANCE", "2026-06-01");
    expect((await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } })).billingMonth?.toISOString().slice(0, 10)).toBe("2026-06-01");
  });

  it("two manual invoices for one client do not collide (no run to be unique on)", async () => {
    const { jun, jul, detach, clientId } = await world();
    await detach(jun.id);
    await detach(jul.id);
    expect(await db.clientInvoice.count({ where: { clientId, runId: null } })).toBe(2);
  });

  it("two different clients of the same company can both be billed from attendance for the same month", async () => {
    const { jun, aug, detach } = await world();
    expect(aug.clientId).not.toBe(jun.clientId);
    await detach(jun.id, "ATTENDANCE", "2026-06-01");
    await detach(aug.id, "ATTENDANCE", "2026-06-01"); // the rule is per client, not per company
    expect(await db.clientInvoice.count({ where: { organizationId: jun.organizationId, source: "ATTENDANCE", billingMonth: new Date("2026-06-01T00:00:00Z") } })).toBe(2);
  });

  it("a client's month can be billed from attendance once, until that invoice is cancelled; other months and other clients are free", async () => {
    const { jun, jul, detach, unprotected, t } = await world();
    await detach(jun.id, "ATTENDANCE", "2026-06-01");
    await expect(detach(jul.id, "ATTENDANCE", "2026-06-01")).rejects.toThrow(/ClientInvoice_attendance_month_key|unique/i);
    await detach(jul.id, "ATTENDANCE", "2026-07-01"); // another month: allowed
    await db.$executeRaw`UPDATE "ClientInvoice" SET "status" = 'CANCELLED' WHERE id = ${jun.id}`; // cancelling is allowed after posting
    await unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "billingMonth" = '2026-06-01'::date WHERE id = ${jul.id}`); // the cancelled one no longer holds June
    expect((await db.clientInvoice.findUniqueOrThrow({ where: { id: jul.id } })).billingMonth?.toISOString().slice(0, 10)).toBe("2026-06-01");
    // another company's client billing the same month is not in the way: the rule is per organisation and client
    const other = await world();
    await other.detach(other.jun.id, "ATTENDANCE", "2026-06-01");
    expect(t.org.id).not.toBe(other.t.org.id);
  });
});

describe("invoice source: a no-run invoice through the ordinary flow", () => {
  it("is listed and opens, with no run and no period, and only for its own company", async () => {
    const { fin, jun, detach, t } = await world();
    await detach(jun.id, "MANUAL", "2026-06-01");
    const listed = (await listInvoices(fin)).find((i) => i.id === jun.id);
    expect(listed?.run).toBeNull();
    expect(listed?.period).toBeNull();
    expect(listed?.source).toBe("MANUAL");
    const opened = await getInvoice(fin, jun.id);
    expect(opened?.run).toBeNull();
    expect(opened?.lines.length).toBeGreaterThan(0);
    const other = await billingWorld();
    expect(await getInvoice(other.t.ctx("FINANCE", null, 1), jun.id)).toBeNull();
    expect(t.org.id).not.toBe(other.t.org.id);
  });

  it("takes a receipt and an approved credit note to the exact kobo, and the ledger check stays clean", async () => {
    const { fin, boss, jun, detach, clientId, t } = await world();
    await detach(jun.id);
    expect(await findings(t.org.id)).toEqual([]);
    await recordClientReceipt(fin, { clientId, amount: 1_000_000, receivedDate: "2026-10-05", method: "Transfer", allocations: [{ invoiceId: jun.id, cash: 1_000_000 }] } as never);
    const note = await raiseNote(fin, { type: "CREDIT", invoiceId: jun.id, noteDate: "2026-09-15", reasonCode: "DISCOUNT", reason: "Volume discount agreed for the quarter", netAmount: 400_000, vatAmount: 0 } as never);
    await decideNote(boss, note.id, true);
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: jun.id } });
    expect(num(row.amountPaid)).toBe(1_000_000);
    expect(num(row.totalCredits)).toBe(400_000);
    expect(row.runId).toBeNull(); // still stands on its own
    const open = (await openInvoicesFor(fin, clientId)).find((i) => i.id === jun.id);
    expect(open?.balance).toBe(2_600_000); // 4,000,000 less 1,000,000 paid less 400,000 credited
    expect(await findings(t.org.id)).toEqual([]);
  });

  it("a draft with no run can be discarded, and the audit row says there was no run", async () => {
    const { fin, jun, unprotected, t } = await world();
    await unprotected(db.$executeRaw`UPDATE "ClientInvoice" SET "status" = 'DRAFT', "invoiceNumber" = 'DRAFT-NORUN0001', "runId" = NULL, "periodId" = NULL, "source" = 'MANUAL' WHERE id = ${jun.id}`);
    await discardDraft(fin, jun.id, "Entered in error, to be redone");
    expect(await db.clientInvoice.count({ where: { id: jun.id } })).toBe(0);
    const audit = await db.auditLog.findFirst({ where: { organizationId: t.org.id, action: "CLIENT_INVOICE_DISCARD", entityId: jun.id } });
    const old = audit?.oldValue as { runId: string | null; source?: string } | null;
    expect(old?.runId).toBeNull();
    expect(old?.source).toBe("MANUAL");
  });
});
