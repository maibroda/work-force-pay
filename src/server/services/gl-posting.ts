/**
 * General-ledger posting for client billing (AR), vendor billing (AP), and fixed-asset
 * depreciation — the counterpart to accounting.ts's payroll posting, using the same
 * JournalEntry/JournalLine tables and the same "one balanced journal per event" shape, but with
 * `runId` left null (see the JournalEntry model comment in schema.prisma).
 *
 * Each function here is called from inside the caller's own transaction (mirroring
 * accounting.ts#postRunToGl's `tx: Tx = db` pattern), so the business record and its journal
 * commit together — an invoice can never exist without its posting, or vice versa.
 *
 * Simplifications versus a full ledger: all AP spend posts to one generic expense account
 * regardless of vendor category (no per-category expense mapping yet); VAT on a purchase is
 * folded into that same expense rather than tracked as a separate input-VAT receivable; AR/AP
 * cash movements always post to one default "Cash and Bank — Operating" account rather than the
 * specific BankAccount involved, since ClientReceipt/VendorPayment don't carry a bankAccountId
 * (see bank-reconciliation.ts's own note on this same limitation).
 */
import { num, round2 } from "@/lib/money";
import type { Ctx } from "@/lib/auth/context";
import { type Tx } from "./_base";
import { ensureDefaultChart } from "./accounting";
import { mirrorLines, postJournal as enginePost, validateJournal } from "./posting";
import type { LineDimensions } from "@/lib/dimensions";

const ACCOUNTS = {
  AR: "1200",
  WHT_RECEIVABLE: "1220",
  CASH: "1230",
  FIXED_ASSETS_COST: "1240",
  ACCUM_DEPRECIATION: "1250",
  AP: "2180",
  VAT_PAYABLE: "2190",
  CLIENT_ADVANCES: "2192",
  WHT_PAYABLE: "2195",
  OPENING_BALANCE_EQUITY: "3100",
  REVENUE: "4100",
  CLIENT_DEDUCTIONS: "4190",
  GAIN_LOSS_ON_DISPOSAL: "4200",
  VENDOR_EXPENSE: "5400",
  DEPRECIATION_EXPENSE: "5410",
  STAFF_LOANS: "1210",
  LOAN_WRITE_OFF: "5420",
} as const;

interface DraftLine {
  accountCode: string;
  description: string;
  debit: number;
  credit: number;
  /** Who and what this line is for (client, contract, cost centre, asset …). */
  dimensions?: LineDimensions;
}

/** The document a journal came from, so the ledger line can be traced back to it. */
interface SourceRef {
  type: string;
  id?: string;
}

/**
 * Adapts the account-code drafts used in this file to the posting engine, which owns every rule: balance, active
 * accounts, open accounting period, numbering, source reference and audit. Nothing here writes a journal itself.
 */
async function postJournal(
  ctx: Ctx,
  tx: Tx,
  input: { source: string; ref?: SourceRef; postingDate: Date; description: string; lines: DraftLine[] },
) {
  if (!input.lines.some((l) => round2(l.debit) !== 0 || round2(l.credit) !== 0)) return null;
  await ensureDefaultChart(tx, ctx.orgId);
  return enginePost(ctx, tx, engineInput(input));
}

type DraftJournal = { source: string; ref?: SourceRef; postingDate: Date; description: string; lines: DraftLine[] };

function engineInput(input: DraftJournal) {
  return {
    source: input.source,
    sourceType: input.ref?.type,
    sourceId: input.ref?.id,
    postingDate: input.postingDate,
    description: input.description,
    lines: input.lines.map((l) => ({ accountCode: l.accountCode, description: l.description, debit: l.debit, credit: l.credit, dimensions: l.dimensions })),
  };
}

/** Revenue split by contract and beat, so the ledger itself can answer "what did this contract or beat earn". Always sums to the subtotal. */
export function splitRevenue(
  lines: Array<{ contractId?: string | null; beatId?: string | null; amount: unknown }> | undefined,
  subtotal: number,
): Array<{ contractId: string | null; beatId: string | null; amount: number }> {
  const groups = new Map<string, { contractId: string | null; beatId: string | null; amount: number }>();
  for (const l of lines ?? []) {
    const key = `${l.contractId ?? ""}|${l.beatId ?? ""}`;
    const g = groups.get(key) ?? { contractId: l.contractId ?? null, beatId: l.beatId ?? null, amount: 0 };
    g.amount = round2(g.amount + num(l.amount));
    groups.set(key, g);
  }
  const out = [...groups.values()].filter((g) => g.amount !== 0);
  if (!out.length) return [{ contractId: null, beatId: null, amount: round2(subtotal) }];
  const drift = round2(subtotal - out.reduce((a, g) => a + g.amount, 0));
  if (drift) out[0].amount = round2(out[0].amount + drift); // rounding lands on the first group; the total is always exact
  return out;
}

/** Spreads an amount over the contracts and beats an invoice was billed for, in proportion to what each was billed. Always sums to the amount. */
export function splitProportionally(
  lines: Array<{ contractId?: string | null; beatId?: string | null; amount: unknown }> | undefined,
  amount: number,
): Array<{ contractId: string | null; beatId: string | null; amount: number }> {
  const groups = new Map<string, { contractId: string | null; beatId: string | null; weight: number }>();
  for (const l of lines ?? []) {
    const key = `${l.contractId ?? ""}|${l.beatId ?? ""}`;
    const g = groups.get(key) ?? { contractId: l.contractId ?? null, beatId: l.beatId ?? null, weight: 0 };
    g.weight += num(l.amount);
    groups.set(key, g);
  }
  const list = [...groups.values()].filter((g) => g.weight > 0);
  const total = list.reduce((a, g) => a + g.weight, 0);
  if (!list.length || total <= 0) return [{ contractId: null, beatId: null, amount: round2(amount) }];
  const out = list.map((g) => ({ contractId: g.contractId, beatId: g.beatId, amount: round2((amount * g.weight) / total) }));
  const drift = round2(amount - out.reduce((a, g) => a + g.amount, 0));
  if (drift) out[0].amount = round2(out[0].amount + drift);
  return out.filter((g) => g.amount !== 0);
}

// ─────────────────────────────── Accounts receivable ───────────────────────────────

type ArInvoice = {
  id: string;
  clientId: string;
  invoiceNumber: string;
  invoiceDate: Date;
  subtotal: unknown;
  vatAmount: unknown;
  totalAmount: unknown;
  lines?: Array<{ contractId?: string | null; beatId?: string | null; amount: unknown }>;
};

export async function postArInvoice(ctx: Ctx, tx: Tx, invoice: ArInvoice) {
  return postJournal(ctx, tx, arInvoiceJournal(invoice));
}

/**
 * Runs every check posting this invoice would run, writing nothing that is kept: it refuses for the same reasons, in the same words
 * (closed period, inactive account, and so on). Used by the invoice readiness panel. Call it inside a transaction that is rolled back,
 * because the engine may create a missing fiscal year or the default chart while it looks.
 */
export async function validateArInvoice(ctx: Ctx, tx: Tx, invoice: ArInvoice) {
  await ensureDefaultChart(tx, ctx.orgId);
  await validateJournal(ctx, tx, engineInput(arInvoiceJournal(invoice)));
}

/** The journal a client invoice posts: receivable debited, revenue (by contract and beat) and VAT credited. One definition, used to post and to check. */
function arInvoiceJournal(invoice: ArInvoice): DraftJournal {
  const subtotal = num(invoice.subtotal);
  const vat = num(invoice.vatAmount);
  const client = { clientId: invoice.clientId };
  return {
    source: "AR_INVOICE",
    ref: { type: "CLIENT_INVOICE", id: invoice.id },
    postingDate: invoice.invoiceDate,
    description: `Client invoice ${invoice.invoiceNumber}`,
    lines: [
      { accountCode: ACCOUNTS.AR, description: invoice.invoiceNumber, debit: num(invoice.totalAmount), credit: 0, dimensions: client },
      ...splitRevenue(invoice.lines, subtotal).map((r) => ({
        accountCode: ACCOUNTS.REVENUE,
        description: invoice.invoiceNumber,
        debit: 0,
        credit: r.amount,
        dimensions: { ...client, contractId: r.contractId, beatId: r.beatId },
      })),
      ...(vat > 0
        ? [{ accountCode: ACCOUNTS.VAT_PAYABLE, description: invoice.invoiceNumber, debit: 0, credit: vat, dimensions: client }]
        : []),
    ],
  };
}

/**
 * Cancelling an invoice reverses its posting: the mirror image of postArInvoice, dated the day it is cancelled. The
 * original journal stays in the ledger untouched; the reversal sits beside it, so the trail shows both.
 */
export async function postArInvoiceCancellation(
  ctx: Ctx,
  tx: Tx,
  invoice: { id: string; clientId: string; invoiceNumber: string; subtotal: unknown; vatAmount: unknown; totalAmount: unknown },
  on: Date,
) {
  const description = `Reversal of client invoice ${invoice.invoiceNumber} (cancelled)`;
  // Mirror the journal the invoice actually posted, line for line with the same dimensions, so it cancels exactly.
  const original = await tx.journalEntry.findFirst({
    where: { organizationId: ctx.orgId, source: "AR_INVOICE", sourceType: "CLIENT_INVOICE", sourceId: invoice.id },
    include: { lines: { orderBy: { sortOrder: "asc" } } },
  });
  if (original)
    return enginePost(ctx, tx, { source: "AR_INVOICE_CANCEL", sourceType: "CLIENT_INVOICE", sourceId: invoice.id, postingDate: on, description, lines: mirrorLines(original.lines) });
  // An invoice posted before journals recorded their source: rebuild the reversal from its totals.
  const subtotal = num(invoice.subtotal);
  const vat = num(invoice.vatAmount);
  const client = { clientId: invoice.clientId };
  return postJournal(ctx, tx, {
    source: "AR_INVOICE_CANCEL",
    ref: { type: "CLIENT_INVOICE", id: invoice.id },
    postingDate: on,
    description,
    lines: [
      { accountCode: ACCOUNTS.REVENUE, description: invoice.invoiceNumber, debit: subtotal, credit: 0, dimensions: client },
      ...(vat > 0 ? [{ accountCode: ACCOUNTS.VAT_PAYABLE, description: invoice.invoiceNumber, debit: vat, credit: 0, dimensions: client }] : []),
      { accountCode: ACCOUNTS.AR, description: invoice.invoiceNumber, debit: 0, credit: num(invoice.totalAmount), dimensions: client },
    ],
  });
}

/**
 * A credit note takes revenue and VAT back and reduces receivables; a debit note does the opposite. The revenue goes to the same
 * contracts and beats the invoice was billed for, in proportion, so the ledger still answers what each of them earned.
 */
export async function postClientNote(
  ctx: Ctx,
  tx: Tx,
  note: { id: string; clientId: string; type: string; noteNumber: string; noteDate: Date; netAmount: unknown; vatAmount: unknown; totalAmount: unknown },
  invoice: { invoiceNumber: string; lines?: Array<{ contractId?: string | null; beatId?: string | null; amount: unknown }> },
) {
  const credit = note.type === "CREDIT";
  const net = num(note.netAmount);
  const vat = num(note.vatAmount);
  const client = { clientId: note.clientId };
  const description = `${credit ? "Credit" : "Debit"} note ${note.noteNumber} on ${invoice.invoiceNumber}`;
  const revenue = splitProportionally(invoice.lines, net).map((r) => ({
    accountCode: ACCOUNTS.REVENUE,
    description,
    debit: credit ? r.amount : 0,
    credit: credit ? 0 : r.amount,
    dimensions: { ...client, contractId: r.contractId, beatId: r.beatId },
  }));
  return postJournal(ctx, tx, {
    source: credit ? "AR_CREDIT_NOTE" : "AR_DEBIT_NOTE",
    ref: { type: "CLIENT_NOTE", id: note.id },
    postingDate: note.noteDate,
    description,
    lines: [
      { accountCode: ACCOUNTS.AR, description, debit: credit ? 0 : num(note.totalAmount), credit: credit ? num(note.totalAmount) : 0, dimensions: client },
      ...revenue,
      ...(vat > 0 ? [{ accountCode: ACCOUNTS.VAT_PAYABLE, description, debit: credit ? vat : 0, credit: credit ? 0 : vat, dimensions: client }] : []),
    ],
  });
}

export async function postArReceipt(
  ctx: Ctx,
  tx: Tx,
  receipt: { id?: string; clientId?: string; amount: unknown; receivedDate: Date },
  invoiceNumber: string,
) {
  const amount = num(receipt.amount);
  return postJournal(ctx, tx, {
    source: "AR_RECEIPT",
    ref: { type: "CLIENT_RECEIPT", id: receipt.id },
    postingDate: receipt.receivedDate,
    description: `Receipt against ${invoiceNumber}`,
    lines: [
      { accountCode: ACCOUNTS.CASH, description: invoiceNumber, debit: amount, credit: 0, dimensions: { clientId: receipt.clientId } },
      { accountCode: ACCOUNTS.AR, description: invoiceNumber, debit: 0, credit: amount, dimensions: { clientId: receipt.clientId } },
    ],
  });
}

/**
 * A client receipt that may settle several invoices: cash in, tax the client withheld, the invoices it settles (receivables, at
 * the gross of cash and withholding), and whatever is left held as a client advance until it is applied or refunded.
 */
export async function postClientReceipt(
  ctx: Ctx,
  tx: Tx,
  receipt: { id: string; clientId: string; receiptNumber: string; receivedDate: Date; amount: unknown; whtWithheld: unknown },
  allocatedGross: number,
) {
  const cash = num(receipt.amount);
  const wht = num(receipt.whtWithheld);
  const client = { clientId: receipt.clientId };
  const held = Math.round((cash + wht - allocatedGross) * 100) / 100;
  return postJournal(ctx, tx, {
    source: "AR_RECEIPT",
    ref: { type: "CLIENT_RECEIPT", id: receipt.id },
    postingDate: receipt.receivedDate,
    description: `Receipt ${receipt.receiptNumber}`,
    lines: [
      { accountCode: ACCOUNTS.CASH, description: receipt.receiptNumber, debit: cash, credit: 0, dimensions: client },
      ...(wht > 0 ? [{ accountCode: ACCOUNTS.WHT_RECEIVABLE, description: `${receipt.receiptNumber} tax withheld`, debit: wht, credit: 0, dimensions: client }] : []),
      ...(allocatedGross > 0 ? [{ accountCode: ACCOUNTS.AR, description: receipt.receiptNumber, debit: 0, credit: allocatedGross, dimensions: client }] : []),
      ...(held > 0 ? [{ accountCode: ACCOUNTS.CLIENT_ADVANCES, description: `${receipt.receiptNumber} held as an advance`, debit: 0, credit: held, dimensions: client }] : []),
    ],
  });
}

/** Applies part of an advance to invoices (the advance account is debited, receivables credited), or takes it back. */
export async function postAdvanceMovement(
  ctx: Ctx,
  tx: Tx,
  move: { source: "AR_ALLOCATION" | "AR_ALLOCATION_REVERSAL"; sourceType: string; sourceId: string; clientId: string; amount: number; on: Date; description: string },
) {
  const client = { clientId: move.clientId };
  const apply = move.source === "AR_ALLOCATION";
  return postJournal(ctx, tx, {
    source: move.source,
    ref: { type: move.sourceType, id: move.sourceId },
    postingDate: move.on,
    description: move.description,
    lines: [
      { accountCode: apply ? ACCOUNTS.CLIENT_ADVANCES : ACCOUNTS.AR, description: move.description, debit: move.amount, credit: 0, dimensions: client },
      { accountCode: apply ? ACCOUNTS.AR : ACCOUNTS.CLIENT_ADVANCES, description: move.description, debit: 0, credit: move.amount, dimensions: client },
    ],
  });
}

/** Money returned to a client out of an advance. */
export async function postClientRefund(ctx: Ctx, tx: Tx, refund: { id: string; clientId: string; refundNumber: string; refundDate: Date; amount: unknown }) {
  const amount = num(refund.amount);
  const client = { clientId: refund.clientId };
  return postJournal(ctx, tx, {
    source: "AR_REFUND",
    ref: { type: "CLIENT_REFUND", id: refund.id },
    postingDate: refund.refundDate,
    description: `Refund ${refund.refundNumber}`,
    lines: [
      { accountCode: ACCOUNTS.CLIENT_ADVANCES, description: refund.refundNumber, debit: amount, credit: 0, dimensions: client },
      { accountCode: ACCOUNTS.CASH, description: refund.refundNumber, debit: 0, credit: amount, dimensions: client },
    ],
  });
}

export async function postArDeduction(
  ctx: Ctx,
  tx: Tx,
  deduction: { id?: string; clientId?: string; type: string; amount: unknown; createdAt?: Date },
  invoiceNumber: string,
) {
  const amount = num(deduction.amount);
  const debitAccount = deduction.type === "WITHHOLDING_TAX" ? ACCOUNTS.WHT_RECEIVABLE : ACCOUNTS.CLIENT_DEDUCTIONS;
  return postJournal(ctx, tx, {
    source: "AR_DEDUCTION",
    ref: { type: "CLIENT_INVOICE_DEDUCTION", id: deduction.id },
    postingDate: deduction.createdAt ?? new Date(),
    description: `Deduction against ${invoiceNumber} (${deduction.type})`,
    lines: [
      { accountCode: debitAccount, description: invoiceNumber, debit: amount, credit: 0, dimensions: { clientId: deduction.clientId } },
      { accountCode: ACCOUNTS.AR, description: invoiceNumber, debit: 0, credit: amount, dimensions: { clientId: deduction.clientId } },
    ],
  });
}

// ─────────────────────────────── Accounts payable ───────────────────────────────

export async function postApInvoice(
  ctx: Ctx,
  tx: Tx,
  invoice: { id?: string; costCenterId?: string | null; invoiceNumber: string; invoiceDate: Date; totalAmount: unknown },
) {
  const total = num(invoice.totalAmount);
  return postJournal(ctx, tx, {
    source: "AP_INVOICE",
    ref: { type: "PURCHASE_INVOICE", id: invoice.id },
    postingDate: invoice.invoiceDate,
    description: `Vendor bill ${invoice.invoiceNumber}`,
    lines: [
      { accountCode: ACCOUNTS.VENDOR_EXPENSE, description: invoice.invoiceNumber, debit: total, credit: 0, dimensions: { costCenterId: invoice.costCenterId } },
      { accountCode: ACCOUNTS.AP, description: invoice.invoiceNumber, debit: 0, credit: total },
    ],
  });
}

/** Cancelling a vendor bill reverses its posting, dated the day it is cancelled; the original journal stays. */
export async function postApInvoiceCancellation(
  ctx: Ctx,
  tx: Tx,
  invoice: { id?: string; invoiceNumber: string; totalAmount: unknown },
  on: Date,
) {
  const total = num(invoice.totalAmount);
  const description = `Reversal of vendor bill ${invoice.invoiceNumber} (cancelled)`;
  const original = invoice.id
    ? await tx.journalEntry.findFirst({
        where: { organizationId: ctx.orgId, source: "AP_INVOICE", sourceType: "PURCHASE_INVOICE", sourceId: invoice.id },
        include: { lines: { orderBy: { sortOrder: "asc" } } },
      })
    : null;
  if (original)
    return enginePost(ctx, tx, { source: "AP_INVOICE_CANCEL", sourceType: "PURCHASE_INVOICE", sourceId: invoice.id, postingDate: on, description, lines: mirrorLines(original.lines) });
  return postJournal(ctx, tx, {
    source: "AP_INVOICE_CANCEL",
    ref: { type: "PURCHASE_INVOICE", id: invoice.id },
    postingDate: on,
    description,
    lines: [
      { accountCode: ACCOUNTS.AP, description: invoice.invoiceNumber, debit: total, credit: 0 },
      { accountCode: ACCOUNTS.VENDOR_EXPENSE, description: invoice.invoiceNumber, debit: 0, credit: total, dimensions: { costCenterId: (invoice as { costCenterId?: string | null }).costCenterId } },
    ],
  });
}

export async function postApPayment(
  ctx: Ctx,
  tx: Tx,
  payment: { id?: string; amount: unknown; paidDate: Date },
  invoiceNumber: string,
) {
  const amount = num(payment.amount);
  return postJournal(ctx, tx, {
    source: "AP_PAYMENT",
    ref: { type: "VENDOR_PAYMENT", id: payment.id },
    postingDate: payment.paidDate,
    description: `Payment against ${invoiceNumber}`,
    lines: [
      { accountCode: ACCOUNTS.AP, description: invoiceNumber, debit: amount, credit: 0 },
      { accountCode: ACCOUNTS.CASH, description: invoiceNumber, debit: 0, credit: amount },
    ],
  });
}

export async function postApDeduction(
  ctx: Ctx,
  tx: Tx,
  deduction: { id?: string; type: string; amount: unknown; createdAt?: Date },
  invoiceNumber: string,
) {
  const amount = num(deduction.amount);
  const creditAccount = deduction.type === "WITHHOLDING_TAX" ? ACCOUNTS.WHT_PAYABLE : ACCOUNTS.VENDOR_EXPENSE;
  return postJournal(ctx, tx, {
    source: "AP_DEDUCTION",
    ref: { type: "PURCHASE_INVOICE_DEDUCTION", id: deduction.id },
    postingDate: deduction.createdAt ?? new Date(),
    description: `Deduction against ${invoiceNumber} (${deduction.type})`,
    lines: [
      { accountCode: ACCOUNTS.AP, description: invoiceNumber, debit: amount, credit: 0 },
      { accountCode: creditAccount, description: invoiceNumber, debit: 0, credit: amount },
    ],
  });
}

// ─────────────────────────────── Bank accounts & fixed assets ───────────────────────────────

/** Brings a bank account's opening balance onto the books against Opening Balance Equity. */
export async function postBankAccountOpening(
  ctx: Ctx,
  tx: Tx,
  account: { id?: string; name: string; openingBalance: unknown; openingDate: Date },
) {
  const amount = num(account.openingBalance);
  if (amount === 0) return null;
  return postJournal(ctx, tx, {
    source: "BANK_ACCOUNT_OPENING",
    ref: { type: "BANK_ACCOUNT", id: account.id },
    postingDate: account.openingDate,
    description: `Opening balance — ${account.name}`,
    lines:
      amount > 0
        ? [
            { accountCode: ACCOUNTS.CASH, description: account.name, debit: amount, credit: 0 },
            { accountCode: ACCOUNTS.OPENING_BALANCE_EQUITY, description: account.name, debit: 0, credit: amount },
          ]
        : [
            { accountCode: ACCOUNTS.OPENING_BALANCE_EQUITY, description: account.name, debit: -amount, credit: 0 },
            { accountCode: ACCOUNTS.CASH, description: account.name, debit: 0, credit: -amount },
          ],
  });
}

/** Capitalizes a newly-recorded fixed asset, assumed paid from the operating account (this app
 *  doesn't link a FixedAsset to the PurchaseInvoice that may have billed it, so a vendor-billed
 *  acquisition posts twice — once as a vendor expense, once as this capitalization — a known
 *  simplification rather than a bug). */
export async function postFixedAssetAcquisition(
  ctx: Ctx,
  tx: Tx,
  asset: { id?: string; costCenterId?: string | null; assignedToEmployeeId?: string | null; assetNumber: string; acquisitionDate: Date; cost: unknown },
) {
  const cost = num(asset.cost);
  const dims = { fixedAssetId: asset.id, costCenterId: asset.costCenterId, employeeId: asset.assignedToEmployeeId };
  return postJournal(ctx, tx, {
    source: "FIXED_ASSET_ACQUISITION",
    ref: { type: "FIXED_ASSET", id: asset.id },
    postingDate: asset.acquisitionDate,
    description: `Fixed asset acquired — ${asset.assetNumber}`,
    lines: [
      { accountCode: ACCOUNTS.FIXED_ASSETS_COST, description: asset.assetNumber, debit: cost, credit: 0, dimensions: dims },
      { accountCode: ACCOUNTS.CASH, description: asset.assetNumber, debit: 0, credit: cost },
    ],
  });
}

/** Removes a disposed asset from the books: clears its cost and accumulated depreciation, brings
 *  in the sale proceeds, and plugs the difference to gain/(loss) on disposal. */
export async function postFixedAssetDisposal(
  ctx: Ctx,
  tx: Tx,
  asset: { id?: string; costCenterId?: string | null; assignedToEmployeeId?: string | null; assetNumber: string; disposalDate: Date; cost: unknown; disposalProceeds: unknown },
  accumulatedDepreciationAtDisposal: number,
) {
  const cost = num(asset.cost);
  const proceeds = num(asset.disposalProceeds);
  const netBookValue = round2(cost - accumulatedDepreciationAtDisposal);
  const gainOrLoss = round2(proceeds - netBookValue);
  const dims = { fixedAssetId: asset.id, costCenterId: asset.costCenterId, employeeId: asset.assignedToEmployeeId };
  const lines: DraftLine[] = [
    { accountCode: ACCOUNTS.ACCUM_DEPRECIATION, description: asset.assetNumber, debit: accumulatedDepreciationAtDisposal, credit: 0, dimensions: dims },
    { accountCode: ACCOUNTS.CASH, description: asset.assetNumber, debit: proceeds, credit: 0 },
    { accountCode: ACCOUNTS.FIXED_ASSETS_COST, description: asset.assetNumber, debit: 0, credit: cost, dimensions: dims },
  ];
  if (gainOrLoss > 0)
    lines.push({ accountCode: ACCOUNTS.GAIN_LOSS_ON_DISPOSAL, description: asset.assetNumber, debit: 0, credit: gainOrLoss, dimensions: dims });
  else if (gainOrLoss < 0)
    lines.push({ accountCode: ACCOUNTS.GAIN_LOSS_ON_DISPOSAL, description: asset.assetNumber, debit: -gainOrLoss, credit: 0, dimensions: dims });
  return postJournal(ctx, tx, {
    source: "FIXED_ASSET_DISPOSAL",
    ref: { type: "FIXED_ASSET", id: asset.id },
    postingDate: asset.disposalDate,
    description: `Fixed asset disposed — ${asset.assetNumber}`,
    lines,
  });
}

// ─────────────────────────────── Fixed-asset depreciation ───────────────────────────────

export async function postDepreciation(
  ctx: Ctx,
  tx: Tx,
  postingDate: Date,
  periodLabel: string,
  perAssetAmounts: { assetId?: string; costCenterId?: string | null; employeeId?: string | null; assetNumber: string; amount: number }[],
) {
  const lines = perAssetAmounts.filter((a) => round2(a.amount) > 0);
  const total = round2(lines.reduce((a, l) => a + l.amount, 0));
  if (!lines.length || total <= 0) return null;
  return postJournal(ctx, tx, {
    source: "DEPRECIATION",
    ref: { type: "DEPRECIATION_MONTH", id: postingDate.toISOString().slice(0, 7) },
    postingDate,
    description: `Depreciation — ${periodLabel}`,
    lines: [
      ...lines.map((l) => ({
        accountCode: ACCOUNTS.DEPRECIATION_EXPENSE,
        description: l.assetNumber,
        debit: l.amount,
        credit: 0,
        dimensions: { fixedAssetId: l.assetId, costCenterId: l.costCenterId, employeeId: l.employeeId },
      })),
      // accumulated depreciation per asset too, so each asset's net book value can be read from the ledger
      ...lines.map((l) => ({
        accountCode: ACCOUNTS.ACCUM_DEPRECIATION,
        description: l.assetNumber,
        debit: 0,
        credit: l.amount,
        dimensions: { fixedAssetId: l.assetId, costCenterId: l.costCenterId, employeeId: l.employeeId },
      })),
    ],
  });
}

export { ACCOUNTS as GL_POSTING_ACCOUNTS };

// ───────────────────────────── Staff loans & advances ─────────────────────────────
// Repayments taken through payroll credit the staff-loans account via the payroll GL mapping
// (the LOAN / SALARY_ADVANCE heads), so only the cash legs and the write-off post from here.

const loanLabel = (l: { type: string; loanNumber: string }) =>
  `${l.type === "SALARY_ADVANCE" ? "Salary advance" : "Staff loan"} ${l.loanNumber}`;

/** Money paid out: Dr Staff Loans & Advances / Cr Cash. */
export async function postLoanDisbursement(
  ctx: Ctx,
  tx: Tx,
  loan: { id?: string; employeeId?: string; loanNumber: string; type: string; principal: unknown; disbursedOn: Date },
) {
  const amount = num(loan.principal);
  return postJournal(ctx, tx, {
    source: "LOAN_DISBURSEMENT",
    ref: { type: "STAFF_LOAN", id: loan.id },
    postingDate: loan.disbursedOn,
    description: `${loanLabel(loan)} paid out`,
    lines: [
      { accountCode: ACCOUNTS.STAFF_LOANS, description: loan.loanNumber, debit: amount, credit: 0, dimensions: { employeeId: loan.employeeId } },
      { accountCode: ACCOUNTS.CASH, description: loan.loanNumber, debit: 0, credit: amount },
    ],
  });
}

/** Repayment paid straight to the company: Dr Cash / Cr Staff Loans & Advances. */
export async function postLoanCashRepayment(
  ctx: Ctx,
  tx: Tx,
  loan: { id?: string; employeeId?: string; loanNumber: string; type: string },
  amount: number,
  date: Date,
) {
  return postJournal(ctx, tx, {
    source: "LOAN_REPAYMENT",
    ref: { type: "STAFF_LOAN", id: loan.id },
    postingDate: date,
    description: `${loanLabel(loan)} repaid in cash`,
    lines: [
      { accountCode: ACCOUNTS.CASH, description: loan.loanNumber, debit: amount, credit: 0 },
      { accountCode: ACCOUNTS.STAFF_LOANS, description: loan.loanNumber, debit: 0, credit: amount, dimensions: { employeeId: loan.employeeId } },
    ],
  });
}

/** Bad debt: Dr Staff Loan Write-off / Cr Staff Loans & Advances. */
export async function postLoanWriteOff(
  ctx: Ctx,
  tx: Tx,
  loan: { id?: string; employeeId?: string; loanNumber: string; type: string },
  amount: number,
  date: Date,
) {
  return postJournal(ctx, tx, {
    source: "LOAN_WRITE_OFF",
    ref: { type: "STAFF_LOAN", id: loan.id },
    postingDate: date,
    description: `${loanLabel(loan)} written off`,
    lines: [
      { accountCode: ACCOUNTS.LOAN_WRITE_OFF, description: loan.loanNumber, debit: amount, credit: 0, dimensions: { employeeId: loan.employeeId } },
      { accountCode: ACCOUNTS.STAFF_LOANS, description: loan.loanNumber, debit: 0, credit: amount, dimensions: { employeeId: loan.employeeId } },
    ],
  });
}
