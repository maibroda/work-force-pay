import type { Ctx } from "@/lib/auth/context";
import { MoneyError, asKobo, koboFromNaira, koboOrZero, type Kobo } from "@/lib/money-exact";
import { addMonths, monthKey, monthRange } from "@/lib/profitability";
import { receiptPosition } from "@/lib/receipts";
import { addRevenueLines, cumulativeUnbilled, revenueLine, zeroParts, type RevenueLine, type RevenueParts } from "@/lib/revenue-split";
import { watDate } from "@/lib/payroll/hourly";
import { assertCan, BusinessError, db } from "./_base";
import { isRunFrom, runStatusesFrom } from "@/lib/run-status";

/**
 * RECOGNISED, INVOICED AND COLLECTED REVENUE BY CLIENT AND MONTH (G7 of the core workflow audit, decision D6). READ ONLY: it writes nothing, not even an audit entry, and
 * it changes no pay, no invoice and no receipt. The arithmetic and the definitions are in lib/revenue-split.ts.
 *
 * Where each figure comes from, and the month it falls in:
 *   service value : payroll allocations (clientBilling) of payrolls that are LOCKED or PAID, the same rule and the same figures as Profitability by month (G6), so the two pages agree to
 *                   the kobo. A payroll cannot be submitted while attendance is waiting verification, so a locked payroll is verified days x the contract rate in force. Month = the payroll period.
 *   invoiced      : invoices that are issued, partly paid or paid (a draft, a submitted draft and a cancelled invoice are left out), before VAT. Month = the invoice date.
 *   credit/debit  : notes with status APPROVED, before VAT. Month = the note date.
 *   cash          : receipt allocations that have not been reversed (cash applied to an invoice), plus older single-invoice receipts. Month = the day it took effect (the receipt date, or the
 *                   day an advance was applied).
 *   tax withheld  : the withholding tax applied to invoices through receipt allocations. Month as cash.
 *   deductions    : deductions a client applied instead of paying in full (never deleted). Month = the Lagos date they were recorded.
 *   held          : receipts not yet applied to an invoice (advances), as at now, per client. Not a month figure.
 * Every query is scoped to the caller's company.
 *
 * NOT in this report, because nothing in the application stores it: an agreed deduction for an uncovered post. The service value is what payroll billed; it is reduced only by credit notes.
 */

export interface RevenueOptions {
  /** First month, "YYYY-MM". */
  from: string;
  /** Last month, "YYYY-MM". At most 24 months from the first. */
  to: string;
  clientId?: string;
}

export interface RevenueClient {
  clientId: string;
  clientName: string;
  byMonth: Record<string, RevenueLine>;
  total: RevenueLine;
  /** Unbilled running up month by month from the first month shown. */
  unbilledRunning: Record<string, Kobo>;
  /** Receipts not yet applied to an invoice, as at now. */
  heldUnapplied: Kobo;
}

export interface RevenueResult {
  months: string[];
  clients: RevenueClient[];
  monthTotals: Record<string, RevenueLine>;
  total: RevenueLine;
  heldUnapplied: Kobo;
  /** Locked or paid payrolls read. */
  runsIncluded: number;
  /** Months with no locked or paid payroll: nothing was delivered-and-verified yet, which is not the same as zero. */
  monthsWithoutPayroll: string[];
  /** Payrolls in these months that are not locked yet, so their service value is not counted. */
  unlockedRuns: number;
}

const ZERO = asKobo(0);
const utcMonth = (dt: Date) => monthKey(dt.getUTCFullYear(), dt.getUTCMonth() + 1);

function monthsOf(from: string, to: string): string[] {
  try {
    return monthRange(from, to);
  } catch (e) {
    if (e instanceof MoneyError) throw new BusinessError(e.message);
    throw e;
  }
}

/** The months the page opens on: the six months ending with the latest locked or paid payroll (or this month if there is none). */
export async function defaultRevenueRange(ctx: Ctx, today: Date = new Date()): Promise<{ from: string; to: string }> {
  assertCan(ctx, "analytics.view");
  const latest = await db.payrollRun.findFirst({
    where: { organizationId: ctx.orgId, status: { in: runStatusesFrom("LOCKED") } },
    orderBy: [{ period: { year: "desc" } }, { period: { month: "desc" } }],
    select: { period: { select: { year: true, month: true } } },
  });
  const to = latest ? monthKey(latest.period.year, latest.period.month) : monthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
  return { from: addMonths(to, -5), to };
}

export async function revenueSplit(ctx: Ctx, opts: RevenueOptions): Promise<RevenueResult> {
  assertCan(ctx, "analytics.view");
  const months = monthsOf(opts.from, opts.to);
  const wanted = new Set(months);
  const first = new Date(`${months[0]}-01T00:00:00Z`);
  const lastM = months[months.length - 1];
  const after = new Date(`${addMonths(lastM, 1)}-01T00:00:00Z`); // the day after the last month ends

  if (opts.clientId && !(await db.client.findFirst({ where: { id: opts.clientId, organizationId: ctx.orgId }, select: { id: true } }))) throw new BusinessError("Client not found.");
  const clientScope = opts.clientId ? { clientId: opts.clientId } : {};

  // parts[clientId][month]
  const parts = new Map<string, Map<string, RevenueParts>>();
  const put = (clientId: string, month: string, f: (p: RevenueParts) => Partial<RevenueParts>) => {
    if (!wanted.has(month)) return;
    const byMonth = parts.get(clientId) ?? new Map<string, RevenueParts>();
    const cur = byMonth.get(month) ?? zeroParts();
    byMonth.set(month, { ...cur, ...f(cur) });
    parts.set(clientId, byMonth);
  };
  const add = (a: Kobo, b: Kobo): Kobo => asKobo(a + b);

  // 1. service value: locked or paid payrolls in the months asked for
  const years = months.map((m) => Number(m.slice(0, 4)));
  const allRuns = await db.payrollRun.findMany({
    where: { organizationId: ctx.orgId, period: { year: { gte: Math.min(...years), lte: Math.max(...years) } } },
    select: { id: true, status: true, period: { select: { year: true, month: true } } },
  });
  const inRange = allRuns.filter((r) => wanted.has(monthKey(r.period.year, r.period.month)));
  const runs = inRange.filter((r) => isRunFrom(r.status, "LOCKED"));
  const unlockedRuns = inRange.filter((r) => !isRunFrom(r.status, "LOCKED") && r.status !== "SUPERSEDED").length;
  const runMonth = new Map(runs.map((r) => [r.id, monthKey(r.period.year, r.period.month)]));
  const monthsWithoutPayroll = months.filter((m) => ![...runMonth.values()].includes(m));

  if (runs.length) {
    const groups = await db.payrollAllocation.groupBy({
      by: ["runId", "contractId"],
      where: { organizationId: ctx.orgId, runId: { in: runs.map((r) => r.id) }, contractId: { not: null } },
      _sum: { clientBilling: true },
    });
    const contractIds = [...new Set(groups.map((g) => g.contractId!))];
    const contracts = await db.contract.findMany({ where: { organizationId: ctx.orgId, id: { in: contractIds }, ...clientScope }, select: { id: true, clientId: true } });
    const clientOf = new Map(contracts.map((c) => [c.id, c.clientId]));
    for (const g of groups) {
      const clientId = clientOf.get(g.contractId!);
      if (!clientId) continue;
      put(clientId, runMonth.get(g.runId)!, (p) => ({ serviceValue: add(p.serviceValue, koboOrZero(g._sum.clientBilling)) }));
    }
  }

  // 2. invoices posted in the months
  const invoices = await db.clientInvoice.findMany({
    where: { organizationId: ctx.orgId, ...clientScope, status: { in: ["ISSUED", "PARTIALLY_PAID", "PAID"] }, invoiceDate: { gte: first, lt: after } },
    select: { clientId: true, invoiceDate: true, subtotal: true, vatAmount: true },
  });
  for (const i of invoices) put(i.clientId, utcMonth(i.invoiceDate), (p) => ({ invoicedNet: add(p.invoicedNet, koboOrZero(i.subtotal)), invoicedVat: add(p.invoicedVat, koboOrZero(i.vatAmount)) }));

  // 3. approved credit and debit notes
  const notes = await db.clientNote.findMany({
    where: { organizationId: ctx.orgId, ...clientScope, status: "APPROVED", noteDate: { gte: first, lt: after } },
    select: { clientId: true, type: true, noteDate: true, netAmount: true },
  });
  for (const n of notes) {
    const k = koboOrZero(n.netAmount);
    put(n.clientId, utcMonth(n.noteDate), (p) => (n.type === "CREDIT" ? { creditNotesNet: add(p.creditNotesNet, k) } : { debitNotesNet: add(p.debitNotesNet, k) }));
  }

  // 4. cash and tax withheld applied to invoices, not reversed
  const allocations = await db.receiptAllocation.findMany({
    where: { organizationId: ctx.orgId, reversedAt: null, appliedOn: { gte: first, lt: after }, ...(opts.clientId ? { invoice: { clientId: opts.clientId } } : {}) },
    select: { appliedOn: true, cashAmount: true, whtAmount: true, invoice: { select: { clientId: true } } },
  });
  for (const a of allocations) put(a.invoice.clientId, utcMonth(a.appliedOn), (p) => ({ cash: add(p.cash, koboOrZero(a.cashAmount)), whtApplied: add(p.whtApplied, koboOrZero(a.whtAmount)) }));

  // older single-invoice receipts carry no allocation: the whole amount was cash on the invoice
  const legacy = await db.clientReceipt.findMany({
    where: { organizationId: ctx.orgId, ...clientScope, invoiceId: { not: null }, receivedDate: { gte: first, lt: after } },
    select: { clientId: true, receivedDate: true, amount: true },
  });
  for (const r of legacy) put(r.clientId, utcMonth(r.receivedDate), (p) => ({ cash: add(p.cash, koboOrZero(r.amount)) }));

  // 5. deductions a client applied
  const deductions = await db.clientInvoiceDeduction.findMany({
    where: { organizationId: ctx.orgId, ...clientScope, createdAt: { gte: new Date(first.getTime() - 86_400_000), lt: new Date(after.getTime() + 86_400_000) } },
    select: { clientId: true, createdAt: true, amount: true },
  });
  for (const x of deductions) put(x.clientId, watDate(x.createdAt).slice(0, 7), (p) => ({ deductions: add(p.deductions, koboOrZero(x.amount)) }));

  // 6. receipts not yet applied (advances), as at now
  const advances = await db.clientReceipt.findMany({
    where: { organizationId: ctx.orgId, ...clientScope, invoiceId: null },
    select: {
      clientId: true,
      amount: true,
      whtWithheld: true,
      allocations: { where: { reversedAt: null }, select: { cashAmount: true, whtAmount: true } },
      refunds: { where: { status: { in: ["PENDING", "APPROVED"] } }, select: { amount: true } },
    },
  });
  const held = new Map<string, Kobo>();
  for (const r of advances) {
    const pos = receiptPosition(
      { amount: Number(r.amount), whtWithheld: Number(r.whtWithheld) },
      r.allocations.map((a) => ({ cash: Number(a.cashAmount), wht: Number(a.whtAmount) })),
      r.refunds.reduce((s, x) => s + Number(x.amount), 0),
    );
    if (pos.held > 0) held.set(r.clientId, add(held.get(r.clientId) ?? ZERO, koboFromNaira(pos.held)));
  }

  // 7. lines, per client
  const clientIds = [...new Set([...parts.keys(), ...held.keys()])];
  const names = clientIds.length ? await db.client.findMany({ where: { organizationId: ctx.orgId, id: { in: clientIds } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(names.map((c) => [c.id, c.name]));
  const empty = revenueLine(zeroParts());
  const clients: RevenueClient[] = clientIds
    .map((clientId) => {
      const byMonth: Record<string, RevenueLine> = Object.fromEntries(months.map((m) => [m, parts.get(clientId)?.has(m) ? revenueLine(parts.get(clientId)!.get(m)!) : empty]));
      const running = cumulativeUnbilled(months.map((m) => byMonth[m]));
      return {
        clientId,
        clientName: nameOf.get(clientId) ?? "Unknown client",
        byMonth,
        total: addRevenueLines(months.map((m) => byMonth[m])),
        unbilledRunning: Object.fromEntries(months.map((m, i) => [m, running[i]])),
        heldUnapplied: held.get(clientId) ?? ZERO,
      };
    })
    .sort((a, b) => a.clientName.localeCompare(b.clientName));

  const monthTotals: Record<string, RevenueLine> = Object.fromEntries(months.map((m) => [m, addRevenueLines(clients.map((c) => c.byMonth[m]))]));
  return {
    months,
    clients,
    monthTotals,
    total: addRevenueLines(months.map((m) => monthTotals[m])),
    heldUnapplied: asKobo(clients.reduce((s, c) => s + c.heldUnapplied, 0)),
    runsIncluded: runs.length,
    monthsWithoutPayroll,
    unlockedRuns,
  };
}
