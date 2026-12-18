/**
 * Client billing / invoicing — the accounts-receivable side of payroll. One invoice per client is
 * generated from a payroll run's client billing (see reports.ts `payrollByContractAndCategory`), with
 * one line per employee category billed (Guard, Supervisor, …) — quantity × rate = amount, prefixed
 * with the contract name when a client has more than one contract on the invoice. Invoices are never
 * edited once issued — corrections belong in the next run.
 *
 * Each line's charge-out amount is split **Direct charge** (default 90%) / **Indirect charge**
 * (default 10%) per employer category. VAT is charged on the total Indirect charge only, not on the
 * full subtotal (the direct, pass-through-cost portion of the charge-out rate is not VATable).
 *
 * A client rarely pays the full invoice value in cash: they may withhold tax (WHT), apply a leave-
 * allowance credit, or another agreed deduction. Both cash received (ClientReceipt) and non-cash
 * deductions (ClientInvoiceDeduction — always justified with a reason and evidenced with a supporting
 * document reference) reduce the outstanding balance; either can bring an invoice to PAID.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { addDays, d, iso } from "@/lib/dates";
import { num, round2 } from "@/lib/money";
import { koboFromNaira } from "@/lib/money-exact";
import { watDate } from "@/lib/payroll/hourly";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { nextNumber } from "./numbering";
import { payrollByContractAndCategory, type ContractLine } from "./reports";
import { postArDeduction, postArInvoice, postArInvoiceCancellation, postArReceipt } from "./gl-posting";
import { recordInvoiceTax, resolveTax, reverseInvoiceTax, type ResolvedTax, type TaxGroup } from "./tax-engine";
import { resolveBilling } from "./billing-rules";
import { payrollBillingPreview } from "./payroll";
import { amountDue, effectiveTotal } from "@/lib/notes";
import { splitCharge, taxableOf, type BillingBase, type RuleSource } from "@/lib/billing-rules";
import { isRunFrom, runStatusesFrom } from "@/lib/run-status";

const DEFAULT_PAYMENT_TERMS_DAYS = 30;

export interface GenerateInvoicesOptions {
  /** Leave out to read the rate in force on the invoice date from the tax engine (none, if no tax codes are set up). */
  vatPct?: number;
  whtPct?: number;
  /**
   * Leave both out to bill each contract under its billing rule (its own override, else its service type's, else the
   * built-in 90/10). Giving one or both applies that split to every contract on the run, recorded as typed. Must sum to 100.
   */
  directChargePct?: number;
  indirectChargePct?: number;
}

/** One taxed amount while an invoice is being worked out: the same code and rate across contracts add together. */
type Bucket = { taxCodeId: string | null; ratePct: number; taxable: number };

const addTo = (buckets: Map<string, Bucket>, taxCodeId: string | null, ratePct: number, taxable: number) => {
  if (taxable === 0) return;
  const key = `${taxCodeId ?? ""}|${ratePct}`;
  const b = buckets.get(key) ?? { taxCodeId, ratePct, taxable: 0 };
  b.taxable = round2(b.taxable + taxable);
  buckets.set(key, b);
};

/** Tax is worked out once per code and rate on everything taxable at it, so one rule gives exactly the figure it always did. */
const taxGroupsOf = (m: Map<string, Bucket>): TaxGroup[] => [...m.values()].map((b) => ({ taxCodeId: b.taxCodeId, taxable: b.taxable, ratePct: b.ratePct, amount: round2((b.taxable * b.ratePct) / 100) }));

/** The one rate to show for an invoice: the rate itself when there is a single group, else the blended rate. */
const effectivePct = (list: TaxGroup[], amount: number) => (list.length === 1 ? list[0].ratePct : list.length ? round2((amount / list.reduce((a, x) => a + x.taxable, 0)) * 100) : 0);

type InvoiceLineData = {
  contractId: string;
  billingRuleId: string | null;
  categoryName: string;
  description: string;
  headcount: number;
  rate: number;
  amount: number;
  directCharge: number;
  indirectCharge: number;
  sortOrder: number;
};

/** An invoice worked out for one client, ready to be saved as a draft or posted, or shown as a proforma. */
export interface InvoicePlan {
  clientId: string;
  clientName: string;
  subtotal: number;
  lines: InvoiceLineData[];
  directChargePct: number;
  indirectChargePct: number;
  totalDirectCharge: number;
  totalIndirectCharge: number;
  vatPct: number;
  vatAmount: number;
  whtPct: number;
  whtAmount: number;
  totalAmount: number;
  vatGroups: TaxGroup[];
  whtGroups: TaxGroup[];
  taxBasis: Record<string, unknown>;
}

export interface RunPlan {
  run: { id: string; periodId: string; runNumber: number; period: { name: string; endDate: Date } };
  invoiceDate: Date;
  dueDate: Date;
  plans: InvoicePlan[];
  typedSplit: { directPct: number; indirectPct: number } | null;
  audit: unknown;
}

/**
 * Works out what each client is to be billed for a payroll run: each contract under its billing rule, the split, the tax at
 * the rates in force on the invoice date. Nothing is saved. Shared by invoice generation and the proforma.
 */
export async function planInvoices(ctx: Ctx, tx: Tx, runId: string, opts: GenerateInvoicesOptions, requireLocked: boolean): Promise<RunPlan> {
  const typedSplit =
    opts.directChargePct !== undefined || opts.indirectChargePct !== undefined
      ? { directPct: opts.directChargePct ?? 100 - (opts.indirectChargePct ?? 0), indirectPct: opts.indirectChargePct ?? 100 - (opts.directChargePct ?? 0) }
      : null;
  if (typedSplit && Math.abs(typedSplit.directPct + typedSplit.indirectPct - 100) > 0.01)
    throw new BusinessError("Direct charge % and indirect charge % must add up to 100%.");
  const run = await tx.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, include: { period: true } });
  if (!run) throw new BusinessError("Payroll run not found.");
  if (requireLocked && !isRunFrom(run.status, "LOCKED")) throw new BusinessError("Invoices can only be generated from a locked payroll.");

  const billable = (await payrollByContractAndCategory(ctx, runId)).filter((c) => c.revenue > 0);
  if (!billable.length) throw new BusinessError("No billable client charges on this payroll run.");
  // a contract invoiced from locked attendance is not invoiced from the payroll, and neither is one an attendance invoice already bills for this month: a month is never billed twice (E3b)
  const monthStart = new Date(Date.UTC(run.period.year, run.period.month - 1, 1));
  const onAttendance = new Set((await tx.contract.findMany({ where: { organizationId: ctx.orgId, id: { in: billable.map((c) => c.contractId) }, invoiceBasis: "ATTENDANCE_LOCKED" }, select: { id: true } })).map((c) => c.id));
  const billedFromAttendance = new Set(
    (
      await tx.clientInvoiceLine.findMany({
        where: { contractId: { in: billable.map((c) => c.contractId) }, invoice: { organizationId: ctx.orgId, source: "ATTENDANCE", billingMonth: monthStart, status: { not: "CANCELLED" } } },
        select: { contractId: true },
      })
    ).map((l) => l.contractId),
  );
  const contractLines = billable.filter((c) => !onAttendance.has(c.contractId) && !billedFromAttendance.has(c.contractId));
  if (!contractLines.length) throw new BusinessError("Every billable contract on this payroll run is invoiced from locked attendance, so there is nothing to invoice from the payroll.");
  const invoiceDate = run.period.endDate;
  const dueDate = addDays(invoiceDate, DEFAULT_PAYMENT_TERMS_DAYS);
  const { plans, rules } = await planFromContractLines(ctx, tx, contractLines, opts, typedSplit, invoiceDate);
  return {
    run: { id: run.id, periodId: run.periodId, runNumber: run.runNumber, period: { name: run.period.name, endDate: run.period.endDate } },
    invoiceDate,
    dueDate,
    plans,
    typedSplit,
    audit: {
      period: run.period.name,
      typedSplit,
      typedVatPct: opts.vatPct ?? null,
      typedWhtPct: opts.whtPct ?? null,
      rules,
    },
  };
}

/**
 * From the billable contract lines (revenue per contract and category) to the invoices: one per client, each contract under its billing rule, the direct and indirect split, and the tax at the rates in force on
 * the invoice date. Nothing is saved. The lines come from a saved payroll run (planInvoices) or from the payroll billing preview (an invoice from locked attendance, E3b); the working is the same.
 */
async function planFromContractLines(ctx: Ctx, tx: Tx, contractLines: ContractLine[], opts: GenerateInvoicesOptions, typedSplit: { directPct: number; indirectPct: number } | null, invoiceDate: Date) {
  const byClient = new Map<string, { clientName: string; contracts: typeof contractLines }>();
  for (const c of contractLines) {
    const g = byClient.get(c.clientId) ?? { clientName: c.clientName, contracts: [] };
    g.contracts.push(c);
    byClient.set(c.clientId, g);
  }

  // How each contract is billed on the invoice date: its rule, with the tax rates in force that day (or typed for this run).
  const contractRows = await tx.contract.findMany({ where: { id: { in: contractLines.map((c) => c.contractId) } }, select: { id: true, serviceTypeId: true } });
  const rules = await resolveBilling(tx, ctx.orgId, contractRows, invoiceDate);
  type Taxes = { directPct: number; indirectPct: number; vatBase: BillingBase; whtBase: BillingBase; ruleId: string | null; source: RuleSource; vat: ResolvedTax; wht: ResolvedTax };
  const taxCache = new Map<string, ResolvedTax>();
  const rateFor = async (type: "VAT" | "WHT", base: BillingBase, codeId: string | null, typed: number | undefined): Promise<ResolvedTax> => {
    if (base === "NONE") return { taxCodeId: null, code: null, ratePct: 0, source: "NONE" }; // not charged, so no rate is needed
    const key = `${type}|${codeId ?? ""}|${typed ?? ""}`;
    if (!taxCache.has(key)) taxCache.set(key, await resolveTax(tx, ctx.orgId, type, invoiceDate, typed, codeId));
    return taxCache.get(key)!;
  };
  const how = new Map<string, Taxes>();
  for (const c of contractLines) {
    const r = rules.get(c.contractId)!;
    how.set(c.contractId, {
      directPct: typedSplit?.directPct ?? r.directPct,
      indirectPct: typedSplit?.indirectPct ?? r.indirectPct,
      vatBase: r.vatBase,
      whtBase: r.whtBase,
      ruleId: r.ruleId,
      source: typedSplit ? "TYPED" : r.source,
      vat: await rateFor("VAT", r.vatBase, r.vatTaxCodeId, opts.vatPct),
      wht: await rateFor("WHT", r.whtBase, r.whtTaxCodeId, opts.whtPct),
    });
  }

  const plans: InvoicePlan[] = [];
  for (const [clientId, g] of byClient) {
    const subtotal = round2(g.contracts.reduce((a, c) => a + c.revenue, 0));
    const multiContract = g.contracts.length > 1;
    const lines: InvoiceLineData[] = [];
    const vatBuckets = new Map<string, Bucket>();
    const whtBuckets = new Map<string, Bucket>();
    let i = 0;
    for (const c of g.contracts) {
      const h = how.get(c.contractId)!;
      for (const cat of c.categories.filter((x) => x.revenue > 0)) {
        const { direct, indirect } = splitCharge(cat.revenue, h.directPct); // the two always sum to the line amount
        const part = { amount: cat.revenue, direct, indirect };
        addTo(vatBuckets, h.vat.taxCodeId, h.vat.ratePct, taxableOf(h.vatBase, part));
        addTo(whtBuckets, h.wht.taxCodeId, h.wht.ratePct, taxableOf(h.whtBase, part));
        lines.push({
          contractId: c.contractId,
          billingRuleId: h.ruleId,
          categoryName: cat.categoryName,
          description: multiContract ? `${c.contractName} — ${cat.categoryName}` : cat.categoryName,
          headcount: cat.headcount,
          rate: cat.revenueRate,
          amount: cat.revenue,
          directCharge: direct,
          indirectCharge: indirect,
          sortOrder: i++,
        });
      }
    }
    const totalDirectCharge = round2(lines.reduce((a, l) => a + l.directCharge, 0));
    const totalIndirectCharge = round2(lines.reduce((a, l) => a + l.indirectCharge, 0));
    const vatGroups = taxGroupsOf(vatBuckets);
    const whtGroups = taxGroupsOf(whtBuckets);
    const vatAmount = round2(vatGroups.reduce((a, x) => a + x.amount, 0));
    const whtAmount = round2(whtGroups.reduce((a, x) => a + x.amount, 0));
    const vatPct = effectivePct(vatGroups, vatAmount);
    const whtPct = effectivePct(whtGroups, whtAmount);
    const splits = new Set(g.contracts.map((c) => how.get(c.contractId)!.directPct));
    const directChargePct = splits.size === 1 ? [...splits][0] : round2((totalDirectCharge / subtotal) * 100);
    const summary = (list: TaxGroup[], pct: number, pick: (t: Taxes) => ResolvedTax) => {
      const used = [...new Set(g.contracts.map((c) => pick(how.get(c.contractId)!)))];
      const one = list.length <= 1 && used.every((u) => u.source === used[0].source && u.taxCodeId === used[0].taxCodeId);
      return one ? { code: used[0].code, ratePct: pct, source: used[0].source } : { code: null, ratePct: pct, source: "MIXED" };
    };
    plans.push({
      clientId,
      clientName: g.clientName,
      subtotal,
      lines,
      directChargePct,
      indirectChargePct: round2(100 - directChargePct),
      totalDirectCharge,
      totalIndirectCharge,
      vatPct,
      vatAmount,
      whtPct,
      whtAmount,
      totalAmount: round2(subtotal + vatAmount),
      vatGroups,
      whtGroups,
      taxBasis: {
        date: iso(invoiceDate),
        vat: summary(vatGroups, vatPct, (t) => t.vat),
        wht: summary(whtGroups, whtPct, (t) => t.wht),
        contracts: g.contracts.map((c) => {
          const h = how.get(c.contractId)!;
          return { contractId: c.contractId, contract: c.contractName, source: h.source, ruleId: h.ruleId, directPct: h.directPct, indirectPct: h.indirectPct, vatBase: h.vatBase, whtBase: h.whtBase, vat: { code: h.vat.code, ratePct: h.vat.ratePct, source: h.vat.source }, wht: { code: h.wht.code, ratePct: h.wht.ratePct, source: h.wht.source } };
        }),
        // kept so a draft can be posted later with exactly the tax it was worked out with
        groups: { vat: vatGroups, wht: whtGroups },
      },
    });
  }
  return { plans, rules: [...how.entries()].map(([contractId, h]) => ({ contractId, source: h.source, ruleId: h.ruleId, directPct: h.directPct, vat: h.vat.source, wht: h.wht.source })) };
}

/** Whether invoices are generated as drafts that a second person approves before they post. */
export async function invoiceApprovalRequired(tx: Tx, orgId: string) {
  return (await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { invoiceApprovalRequired: true } })).invoiceApprovalRequired;
}

/**
 * Generates one invoice per billed client from a locked (or paid) payroll run. Where the organization requires approval the invoices
 * are drafts under provisional numbers: not in the ledger, not receivables, and not yet tax records, until a second person
 * approves them. Otherwise they are numbered and posted as they are made.
 */
export async function generateInvoices(ctx: Ctx, runId: string, opts: GenerateInvoicesOptions = {}) {
  assertCan(ctx, "payment.manage");
  if (await db.clientInvoice.count({ where: { runId } })) throw new BusinessError("Invoices already exist for this payroll run.");
  return db.$transaction(async (tx) => {
    const plan = await planInvoices(ctx, tx, runId, opts, true);
    const draft = await invoiceApprovalRequired(tx, ctx.orgId);
    const invoices = [];
    for (const p of plan.plans) {
      const inv = await tx.clientInvoice.create({
        data: {
          organizationId: ctx.orgId,
          clientId: p.clientId,
          runId,
          periodId: plan.run.periodId,
          invoiceNumber: draft ? `DRAFT-${Math.random().toString(36).slice(2, 10).toUpperCase()}` : await nextNumber(tx, ctx.orgId, "INVOICE"),
          status: draft ? "DRAFT" : "ISSUED",
          invoiceDate: plan.invoiceDate,
          dueDate: plan.dueDate,
          subtotal: p.subtotal,
          directChargePct: p.directChargePct,
          indirectChargePct: p.indirectChargePct,
          totalDirectCharge: p.totalDirectCharge,
          totalIndirectCharge: p.totalIndirectCharge,
          vatPct: p.vatPct,
          vatAmount: p.vatAmount,
          whtPct: p.whtPct,
          whtAmount: p.whtAmount,
          totalAmount: p.totalAmount,
          taxBasis: p.taxBasis as never,
          generatedByUserId: ctx.userId,
          createdBy: ctx.name,
          lines: { create: p.lines },
        },
        include: { lines: true },
      });
      if (!draft) {
        await recordInvoiceTax(tx, ctx.orgId, inv, { vat: null, wht: null }, { vat: p.vatGroups, wht: p.whtGroups });
        await postArInvoice(ctx, tx, inv);
      }
      invoices.push(inv);
    }
    await logAudit(ctx, { action: "INVOICES_GENERATE", entity: "PayrollRun", entityId: runId, newValue: { invoices: invoices.length, asDrafts: draft, ...(plan.audit as object) } }, tx);
    return invoices;
  });
}

/**
 * A proforma: what each client would be invoiced for a payroll run, worked out exactly as the invoice would be, but nothing is saved,
 * numbered or posted. It is a preview for the client, not a tax invoice. Available for a payroll that isn't locked yet.
 */
export async function proformaForRun(ctx: Ctx, runId: string, opts: GenerateInvoicesOptions = {}) {
  assertCan(ctx, "client.view");
  const plan = await planInvoices(ctx, db, runId, opts, false);
  const run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { status: true } });
  return { ...plan, runStatus: run.status, alreadyInvoiced: (await db.clientInvoice.count({ where: { runId } })) > 0 };
}

// ───────────────────────────── An invoice made by hand ─────────────────────────────

export const MANUAL_INVOICE_MAX_LINES = 50;

const manualLineSchema = z.object({
  description: z.string({ message: "Describe each line." }).trim().min(1, "Describe each line.").max(300, "A line description can be at most 300 characters."),
  quantity: z.coerce.number({ message: "Quantity must be a whole number of at least 1." }).int("Quantity must be a whole number of at least 1.").min(1, "Quantity must be a whole number of at least 1.").max(1_000_000, "Quantity is too large."),
  rate: z.coerce.number({ message: "Rate must be more than zero." }),
});

export const manualInvoiceSchema = z.object({
  contractId: z.string().min(1, "Choose the contract this invoice is for."),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invoice date must be a date like 2026-10-15."),
  billingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Billing month must be a month like 2026-10."),
  reason: z.string().trim().min(10, "Say why this invoice is raised without a payroll run (at least 10 characters).").max(500),
  lines: z.array(manualLineSchema).min(1, "Add at least one line.").max(MANUAL_INVOICE_MAX_LINES, `An invoice can have at most ${MANUAL_INVOICE_MAX_LINES} lines.`),
  vatPct: z.coerce.number().min(0, "VAT % must be between 0 and 100.").max(100, "VAT % must be between 0 and 100.").optional(),
  whtPct: z.coerce.number().min(0, "Withholding tax % must be between 0 and 100.").max(100, "Withholding tax % must be between 0 and 100.").optional(),
});
export type ManualInvoiceInput = z.input<typeof manualInvoiceSchema>;

/**
 * An invoice for something that is not a payroll run (a recruitment fee, a one-off charge). It is made as a draft, or posted at once where
 * the company does not require approval, and from there it is the same as any other invoice: submitted, approved by someone else, numbered,
 * posted to the ledger and recorded for tax. The contract's billing rule gives the direct and indirect split and which tax applies to what,
 * and the tax engine gives the rate in force on the invoice date (or the rate typed). Each line is quantity x rate, worked out in whole kobo.
 */
export async function createManualInvoice(ctx: Ctx, raw: ManualInvoiceInput) {
  assertCan(ctx, "payment.manage");
  const parsed = manualInvoiceSchema.safeParse(raw);
  if (!parsed.success) throw new BusinessError(parsed.error.issues[0]?.message ?? "The invoice is not complete.");
  const v = parsed.data;
  const invoiceDate = d(v.invoiceDate);
  if (Number.isNaN(invoiceDate.getTime()) || iso(invoiceDate) !== v.invoiceDate) throw new BusinessError("Invoice date must be a date like 2026-10-15.");
  // each line in whole kobo: quantity x rate is an integer, so nothing is rounded and nothing drifts
  const koboLines = v.lines.map((l) => {
    if (!(l.rate > 0)) throw new BusinessError("Rate must be more than zero.");
    let rateKobo: number;
    try {
      rateKobo = koboFromNaira(l.rate, "Rate");
    } catch {
      throw new BusinessError("Rate must be in naira and kobo (two decimal places at most).");
    }
    const amountKobo = rateKobo * l.quantity;
    if (!Number.isSafeInteger(amountKobo) || amountKobo >= 100_000_000_000_00) throw new BusinessError("A line amount is too large.");
    return { description: l.description, quantity: l.quantity, rateKobo, amountKobo };
  });

  return db.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({ where: { id: v.contractId, organizationId: ctx.orgId }, select: { id: true, clientId: true, serviceTypeId: true, name: true, client: { select: { name: true } } } });
    if (!contract) throw new BusinessError("Contract not found.");
    const rule = (await resolveBilling(tx, ctx.orgId, [contract], invoiceDate)).get(contract.id)!;
    const rateFor = async (type: "VAT" | "WHT", base: BillingBase, codeId: string | null, typed: number | undefined): Promise<ResolvedTax> =>
      base === "NONE" ? { taxCodeId: null, code: null, ratePct: 0, source: "NONE" } : resolveTax(tx, ctx.orgId, type, invoiceDate, typed, codeId);
    const vat = await rateFor("VAT", rule.vatBase, rule.vatTaxCodeId, v.vatPct);
    const wht = await rateFor("WHT", rule.whtBase, rule.whtTaxCodeId, v.whtPct);

    const vatBuckets = new Map<string, Bucket>();
    const whtBuckets = new Map<string, Bucket>();
    const lines: InvoiceLineData[] = koboLines.map((l, i) => {
      const amount = l.amountKobo / 100;
      const { direct, indirect } = splitCharge(amount, rule.directPct); // the two always sum to the line amount
      const part = { amount, direct, indirect };
      addTo(vatBuckets, vat.taxCodeId, vat.ratePct, taxableOf(rule.vatBase, part));
      addTo(whtBuckets, wht.taxCodeId, wht.ratePct, taxableOf(rule.whtBase, part));
      return { contractId: contract.id, billingRuleId: rule.ruleId, categoryName: "Manual", description: l.description, headcount: l.quantity, rate: l.rateKobo / 100, amount, directCharge: direct, indirectCharge: indirect, sortOrder: i };
    });
    const subtotal = round2(koboLines.reduce((a, l) => a + l.amountKobo, 0) / 100);
    const totalDirectCharge = round2(lines.reduce((a, l) => a + l.directCharge, 0));
    const totalIndirectCharge = round2(lines.reduce((a, l) => a + l.indirectCharge, 0));
    const vatGroups = taxGroupsOf(vatBuckets);
    const whtGroups = taxGroupsOf(whtBuckets);
    const vatAmount = round2(vatGroups.reduce((a, x) => a + x.amount, 0));
    const whtAmount = round2(whtGroups.reduce((a, x) => a + x.amount, 0));
    const vatPct = effectivePct(vatGroups, vatAmount);
    const whtPct = effectivePct(whtGroups, whtAmount);
    const totalAmount = round2(subtotal + vatAmount);
    const draft = await invoiceApprovalRequired(tx, ctx.orgId);
    const taxBasis = {
      date: iso(invoiceDate),
      vat: { code: vat.code, ratePct: vatPct, source: vat.source },
      wht: { code: wht.code, ratePct: whtPct, source: wht.source },
      contracts: [{ contractId: contract.id, contract: contract.name, source: rule.source, ruleId: rule.ruleId, directPct: rule.directPct, indirectPct: rule.indirectPct, vatBase: rule.vatBase, whtBase: rule.whtBase, vat: { code: vat.code, ratePct: vat.ratePct, source: vat.source }, wht: { code: wht.code, ratePct: wht.ratePct, source: wht.source } }],
      // kept so a draft can be posted later with exactly the tax it was worked out with
      groups: { vat: vatGroups, wht: whtGroups },
    };
    const inv = await tx.clientInvoice.create({
      data: {
        organizationId: ctx.orgId,
        clientId: contract.clientId,
        source: "MANUAL",
        billingMonth: d(`${v.billingMonth}-01`),
        invoiceNumber: draft ? `DRAFT-${Math.random().toString(36).slice(2, 10).toUpperCase()}` : await nextNumber(tx, ctx.orgId, "INVOICE"),
        status: draft ? "DRAFT" : "ISSUED",
        invoiceDate,
        dueDate: addDays(invoiceDate, DEFAULT_PAYMENT_TERMS_DAYS),
        subtotal,
        directChargePct: rule.directPct,
        indirectChargePct: rule.indirectPct,
        totalDirectCharge,
        totalIndirectCharge,
        vatPct,
        vatAmount,
        whtPct,
        whtAmount,
        totalAmount,
        taxBasis: taxBasis as never,
        generatedByUserId: ctx.userId,
        createdBy: ctx.name,
        lines: { create: lines },
      },
      include: { lines: true },
    });
    if (!draft) {
      await recordInvoiceTax(tx, ctx.orgId, inv, { vat: null, wht: null }, { vat: vatGroups, wht: whtGroups });
      await postArInvoice(ctx, tx, inv);
    }
    // ids, totals and the reason only: the text of the lines is not copied into the audit trail
    await logAudit(
      ctx,
      {
        action: "CLIENT_INVOICE_MANUAL_CREATE",
        entity: "ClientInvoice",
        entityId: inv.id,
        reason: v.reason,
        newValue: { source: "MANUAL", clientId: contract.clientId, contractId: contract.id, billingMonth: v.billingMonth, invoiceDate: v.invoiceDate, lines: lines.length, subtotal, vatAmount, total: totalAmount, asDraft: draft, typedVatPct: v.vatPct ?? null, typedWhtPct: v.whtPct ?? null, rule: rule.source, vatRate: vat.source, whtRate: wht.source },
      },
      tx,
    );
    return inv;
  });
}

// ───────────────────────────── An invoice from locked attendance (E3b) ─────────────────────────────

export const attendanceInvoiceSchema = z.object({
  clientId: z.string({ message: "Choose the client." }).min(1, "Choose the client."),
  month: z.string({ message: "Choose the month." }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose the month as year and month, for example 2026-10."),
  /** Blank: the last day of the month. */
  invoiceDate: z.string().optional(),
  vatPct: z.number().min(0, "VAT % cannot be negative.").max(100, "VAT % cannot be more than 100.").optional(),
  whtPct: z.number().min(0, "WHT % cannot be negative.").max(100, "WHT % cannot be more than 100.").optional(),
});
export type AttendanceInvoiceInput = z.input<typeof attendanceInvoiceSchema>;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

function parseAttendanceInvoice(raw: AttendanceInvoiceInput) {
  const parsed = attendanceInvoiceSchema.safeParse(raw);
  if (!parsed.success) throw new BusinessError(parsed.error.issues[0]?.message ?? "The invoice is not complete.");
  return parsed.data;
}

/**
 * The cheap checks that decide whether a client's month may be invoiced from attendance, read from `t` so they can be repeated inside the saving transaction. In the order a person would fix them: the month is
 * over, the date is sensible, the client is theirs, its attendance is locked, a contract is set to invoice on attendance, the payroll period exists, and the month is not already invoiced.
 */
async function checkAttendanceInvoice(ctx: Ctx, t: Tx, v: z.output<typeof attendanceInvoiceSchema>) {
  const label = monthName(v.month);
  const monthStart = d(`${v.month}-01`);
  const monthEnd = new Date(Date.UTC(Number(v.month.slice(0, 4)), Number(v.month.slice(5, 7)), 0));
  if (iso(monthEnd) >= watDate(new Date())) throw new BusinessError(`${label} has not finished yet, so it cannot be invoiced from attendance.`);
  let invoiceDate = monthEnd;
  if (v.invoiceDate) {
    const typed = d(v.invoiceDate);
    if (Number.isNaN(typed.getTime()) || iso(typed) !== v.invoiceDate) throw new BusinessError("Invoice date must be a date like 2026-11-05.");
    if (iso(typed) < iso(monthEnd)) throw new BusinessError(`The invoice date can be the last day of the month or later, not before ${iso(monthEnd)}.`);
    invoiceDate = typed;
  }
  const client = await t.client.findFirst({ where: { id: v.clientId, organizationId: ctx.orgId }, select: { id: true, name: true } });
  if (!client) throw new BusinessError("Client not found.");
  const lock = await t.attendancePeriodLock.findFirst({ where: { organizationId: ctx.orgId, clientId: client.id, month: monthStart, releasedAt: null }, select: { id: true } });
  if (!lock) throw new BusinessError(`${client.name}'s attendance for ${label} is not locked. Lock it first (Operations, attendance lock), so the days cannot change after the invoice is made.`);
  const contracts = await t.contract.findMany({ where: { organizationId: ctx.orgId, clientId: client.id, invoiceBasis: "ATTENDANCE_LOCKED" }, select: { id: true } });
  if (!contracts.length) throw new BusinessError(`No contract of ${client.name} is invoiced from locked attendance. Switch a contract's invoice basis on the Contracts page first.`);
  const period = await t.payrollPeriod.findFirst({ where: { organizationId: ctx.orgId, year: Number(v.month.slice(0, 4)), month: Number(v.month.slice(5, 7)) }, select: { id: true, name: true } });
  if (!period) throw new BusinessError(`There is no payroll period for ${label} yet. Create it under Payroll first: the amounts are worked out with the payroll rules.`);
  const existing = await t.clientInvoice.findFirst({ where: { organizationId: ctx.orgId, clientId: client.id, source: "ATTENDANCE", billingMonth: monthStart, status: { not: "CANCELLED" } }, select: { invoiceNumber: true } });
  if (existing) throw new BusinessError(`An invoice from attendance for ${client.name} for ${label} already exists (${existing.invoiceNumber}). Cancel it first to make another.`);
  return { label, monthStart, monthEnd, invoiceDate, dueDate: addDays(invoiceDate, DEFAULT_PAYMENT_TERMS_DAYS), client, contractIds: new Set(contracts.map((c) => c.id)), period };
}

/** Stage one: the checks, then payroll's own calculation of what the client would be billed (the slow part, so it is done before the saving transaction opens). */
async function prepareAttendanceInvoice(ctx: Ctx, v: z.output<typeof attendanceInvoiceSchema>) {
  const c = await checkAttendanceInvoice(ctx, db, v);
  const preview = await payrollBillingPreview(ctx, c.period.id, c.client.id);
  if (preview.blocking.length)
    throw new BusinessError(`The amounts for ${c.client.name} for ${c.label} cannot be trusted yet: ${preview.blocking[0]}${preview.blocking.length > 1 ? ` (and ${preview.blocking.length - 1} more)` : ""}`);
  const onAttendance = preview.contracts.filter((l) => c.contractIds.has(l.contractId) && l.revenue > 0);
  // a contract the payroll already billed for this month is not billed again
  const billedByPayroll = new Set(
    (
      await db.clientInvoiceLine.findMany({
        where: { contractId: { in: onAttendance.map((l) => l.contractId) }, invoice: { organizationId: ctx.orgId, source: "PAYROLL_RUN", periodId: c.period.id, status: { not: "CANCELLED" } } },
        select: { contractId: true },
      })
    ).map((l) => l.contractId),
  );
  const lines = onAttendance.filter((l) => !billedByPayroll.has(l.contractId));
  if (!lines.length)
    throw new BusinessError(
      onAttendance.length
        ? `${c.client.name}'s contracts invoiced from attendance were already billed by a payroll invoice for ${c.label}, so there is nothing left to bill.`
        : `Nothing to bill for ${c.client.name} for ${c.label}: no charges were worked out from the attendance recorded.`,
    );
  return { lines, skippedContractIds: onAttendance.filter((l) => billedByPayroll.has(l.contractId)).map((l) => l.contractId) };
}

/** Stage two: the checks again (inside the saving transaction), and the invoice worked out exactly as a payroll invoice is. Nothing is saved here. */
async function planAttendanceInvoice(ctx: Ctx, tx: Tx, v: z.output<typeof attendanceInvoiceSchema>, prepared: Awaited<ReturnType<typeof prepareAttendanceInvoice>>) {
  const c = await checkAttendanceInvoice(ctx, tx, v);
  const { plans, rules } = await planFromContractLines(ctx, tx, prepared.lines, { vatPct: v.vatPct, whtPct: v.whtPct }, null, c.invoiceDate);
  return { c, plan: plans[0], rules };
}

/** What the invoice from locked attendance would be, worked out in full and saved nowhere: for the screen to show before anyone makes it. */
export async function previewAttendanceInvoice(ctx: Ctx, raw: AttendanceInvoiceInput) {
  assertCan(ctx, "payment.manage");
  const v = parseAttendanceInvoice(raw);
  const prepared = await prepareAttendanceInvoice(ctx, v);
  const { c, plan } = await planAttendanceInvoice(ctx, db, v, prepared);
  return { ...plan, month: v.month, monthLabel: c.label, invoiceDate: c.invoiceDate, dueDate: c.dueDate, periodName: c.period.name };
}

/**
 * An invoice for one client and one finished month, made from that client's LOCKED attendance and not from a payroll run (E3b). It bills exactly what payroll would bill for the same days (the payroll billing
 * preview), only for the contracts set to invoice on attendance, once per client and month; a contract the payroll already billed that month is left out. Drafts, approval, tax, numbering and posting are the
 * invoice's own: where approval is required it is a draft that someone other than its maker approves.
 */
export async function createAttendanceInvoice(ctx: Ctx, raw: AttendanceInvoiceInput) {
  assertCan(ctx, "payment.manage");
  const v = parseAttendanceInvoice(raw);
  const prepared = await prepareAttendanceInvoice(ctx, v);
  return db.$transaction(
    async (tx) => {
      const { c, plan: p, rules } = await planAttendanceInvoice(ctx, tx, v, prepared);
      const draft = await invoiceApprovalRequired(tx, ctx.orgId);
      let inv;
      try {
        inv = await tx.clientInvoice.create({
          data: {
            organizationId: ctx.orgId,
            clientId: p.clientId,
            source: "ATTENDANCE",
            billingMonth: c.monthStart,
            invoiceNumber: draft ? `DRAFT-${Math.random().toString(36).slice(2, 10).toUpperCase()}` : await nextNumber(tx, ctx.orgId, "INVOICE"),
            status: draft ? "DRAFT" : "ISSUED",
            invoiceDate: c.invoiceDate,
            dueDate: c.dueDate,
            subtotal: p.subtotal,
            directChargePct: p.directChargePct,
            indirectChargePct: p.indirectChargePct,
            totalDirectCharge: p.totalDirectCharge,
            totalIndirectCharge: p.totalIndirectCharge,
            vatPct: p.vatPct,
            vatAmount: p.vatAmount,
            whtPct: p.whtPct,
            whtAmount: p.whtAmount,
            totalAmount: p.totalAmount,
            taxBasis: p.taxBasis as never,
            generatedByUserId: ctx.userId,
            createdBy: ctx.name,
            lines: { create: p.lines },
          },
          include: { lines: true },
        });
      } catch (e) {
        if ((e as { code?: string }).code === "P2002") throw new BusinessError(`An invoice from attendance for ${c.client.name} for ${c.label} already exists. Cancel it first to make another.`);
        throw e;
      }
      if (!draft) {
        await recordInvoiceTax(tx, ctx.orgId, inv, { vat: null, wht: null }, { vat: p.vatGroups, wht: p.whtGroups });
        await postArInvoice(ctx, tx, inv);
      }
      // ids, the month and totals only: no names of people or clients
      await logAudit(
        ctx,
        {
          action: "CLIENT_INVOICE_ATTENDANCE_CREATE",
          entity: "ClientInvoice",
          entityId: inv.id,
          newValue: { source: "ATTENDANCE", clientId: p.clientId, month: v.month, payrollPeriodId: c.period.id, invoiceDate: iso(c.invoiceDate), lines: p.lines.length, subtotal: p.subtotal, vatAmount: p.vatAmount, total: p.totalAmount, asDraft: draft, skippedContractIds: prepared.skippedContractIds, rules },
        },
        tx,
      );
      return inv;
    },
    { timeout: 60_000 },
  );
}

// ───────────────────────────── The invoice lifecycle ─────────────────────────────
//
//   DRAFT ──submit──▶ SUBMITTED ──approve (someone else; posts)──▶ ISSUED ──(receipts)──▶ PARTIALLY_PAID / PAID
//     ▲                   │
//     └────── reject ─────┘        a draft can be discarded and the run invoiced again

async function loadInvoice(ctx: Ctx, tx: Tx, id: string) {
  const inv = await tx.clientInvoice.findFirst({ where: { id, organizationId: ctx.orgId }, include: { lines: true } });
  if (!inv) throw new BusinessError("Invoice not found.");
  return inv;
}

export async function submitInvoice(ctx: Ctx, id: string) {
  assertCan(ctx, "payment.manage");
  return db.$transaction(async (tx) => {
    const inv = await loadInvoice(ctx, tx, id);
    if (inv.status !== "DRAFT") throw new BusinessError("Only a draft can be submitted.");
    await tx.clientInvoice.update({ where: { id }, data: { status: "SUBMITTED", submittedBy: ctx.name, submittedByUserId: ctx.userId, submittedAt: new Date(), rejectionNote: null } });
    await logAudit(ctx, { action: "CLIENT_INVOICE_SUBMIT", entity: "ClientInvoice", entityId: id, newValue: { total: num(inv.totalAmount) } }, tx);
  });
}

/**
 * Approves a submitted draft and posts it: the invoice gets its number, its tax records are written and it goes into the ledger,
 * dated the end of the payroll period (which must still accept postings). Not by whoever generated or submitted it.
 */
export async function approveInvoice(ctx: Ctx, id: string) {
  assertCan(ctx, "invoice.approve");
  return db.$transaction(async (tx) => {
    const inv = await loadInvoice(ctx, tx, id);
    if (inv.status !== "SUBMITTED") throw new BusinessError("Only a submitted invoice can be approved.");
    if (inv.generatedByUserId === ctx.userId || inv.submittedByUserId === ctx.userId) throw new BusinessError("You generated or submitted this invoice, so someone else has to approve it.");
    const invoiceNumber = await nextNumber(tx, ctx.orgId, "INVOICE");
    const groups = ((inv.taxBasis ?? {}) as { groups?: { vat: TaxGroup[]; wht: TaxGroup[] } }).groups ?? { vat: [], wht: [] };
    const issued = await tx.clientInvoice.update({
      where: { id },
      data: { invoiceNumber, status: "ISSUED", approvedBy: ctx.name, approvedByUserId: ctx.userId, approvedAt: new Date() },
      include: { lines: true },
    });
    await recordInvoiceTax(tx, ctx.orgId, issued, { vat: null, wht: null }, groups);
    await postArInvoice(ctx, tx, issued); // refused with a clear message if the accounting period is closed
    await logAudit(ctx, { action: "CLIENT_INVOICE_APPROVE", entity: "ClientInvoice", entityId: id, newValue: { invoiceNumber, total: num(inv.totalAmount) } }, tx);
    return issued;
  });
}

/** An approver sends a submitted draft back to be corrected or discarded. */
export async function rejectInvoice(ctx: Ctx, id: string, note: string) {
  assertCan(ctx, "invoice.approve");
  if (!note || note.trim().length < 10) throw new BusinessError("Say why it is being sent back, so the preparer knows what to fix (at least 10 characters).");
  return db.$transaction(async (tx) => {
    const inv = await loadInvoice(ctx, tx, id);
    if (inv.status !== "SUBMITTED") throw new BusinessError("Only a submitted invoice can be sent back.");
    await tx.clientInvoice.update({ where: { id }, data: { status: "DRAFT", rejectionNote: note.trim(), submittedBy: null, submittedByUserId: null, submittedAt: null } });
    await logAudit(ctx, { action: "CLIENT_INVOICE_REJECT", entity: "ClientInvoice", entityId: id, reason: note }, tx);
  });
}

/** Throws a draft away (it was never in the ledger), so the payroll run can be invoiced again, for example after a billing rule changed. */
export async function discardDraft(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "payment.manage");
  if (!reason || reason.trim().length < 5) throw new BusinessError("Say why the draft is being discarded.");
  return db.$transaction(async (tx) => {
    const inv = await loadInvoice(ctx, tx, id);
    if (inv.status !== "DRAFT") throw new BusinessError("Only a draft can be discarded. A submitted one is sent back first; a posted one is cancelled or put right with a note.");
    await tx.clientInvoice.delete({ where: { id } });
    await logAudit(ctx, { action: "CLIENT_INVOICE_DISCARD", entity: "ClientInvoice", entityId: id, oldValue: { provisional: inv.invoiceNumber, total: num(inv.totalAmount), runId: inv.runId ?? null, source: inv.source }, reason }, tx);
  });
}

/** Records that a posted invoice has been sent to the client, and how. */
export async function markInvoiceSent(ctx: Ctx, id: string, via: string) {
  assertCan(ctx, "payment.manage");
  return db.$transaction(async (tx) => {
    const inv = await loadInvoice(ctx, tx, id);
    if (!["ISSUED", "PARTIALLY_PAID", "PAID"].includes(inv.status)) throw new BusinessError("Only a posted invoice can be sent.");
    await tx.clientInvoice.update({ where: { id }, data: { sentAt: new Date(), sentBy: ctx.name, sentVia: via.trim() || null } });
    await logAudit(ctx, { action: "CLIENT_INVOICE_SENT", entity: "ClientInvoice", entityId: id, newValue: { via: via.trim() || null, invoiceNumber: inv.invoiceNumber } }, tx);
  });
}

/** Switches the requirement for a second person's approval of invoices on or off. Audited. */
export async function setInvoiceApprovalRequired(ctx: Ctx, required: boolean) {
  assertCan(ctx, "period.approve");
  const old = await invoiceApprovalRequired(db, ctx.orgId);
  await db.organization.update({ where: { id: ctx.orgId }, data: { invoiceApprovalRequired: required } });
  await logAudit(ctx, { action: "INVOICE_APPROVAL_SETTING", entity: "Organization", entityId: ctx.orgId, oldValue: { required: old }, newValue: { required } });
  return required;
}

export async function listInvoices(
  ctx: Ctx,
  filter: { clientId?: string; status?: string; from?: string; to?: string } = {},
) {
  return db.clientInvoice.findMany({
    where: {
      organizationId: ctx.orgId,
      ...(filter.clientId ? { clientId: filter.clientId } : {}),
      ...(filter.status ? { status: filter.status as never } : {}),
      ...(filter.from || filter.to
        ? {
            invoiceDate: {
              ...(filter.from ? { gte: d(filter.from) } : {}),
              ...(filter.to ? { lte: d(filter.to) } : {}),
            },
          }
        : {}),
    },
    include: { client: true, period: true, run: true },
    orderBy: [{ invoiceDate: "desc" }, { invoiceNumber: "desc" }],
    take: 500,
  });
}

export async function getInvoice(ctx: Ctx, id: string) {
  return db.clientInvoice.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: {
      client: true,
      period: true,
      run: true,
      lines: { include: { beat: true, contract: true }, orderBy: { sortOrder: "asc" } },
      receipts: { orderBy: { receivedDate: "desc" } },
      deductions: { orderBy: { createdAt: "desc" } },
      receiptAllocations: { orderBy: { createdAt: "desc" }, include: { receipt: { select: { id: true, receiptNumber: true, reference: true, method: true } } } },
      adjustmentNotes: { orderBy: { createdAt: "desc" } },
    },
  });
}

/** Runs already LOCKED/PAID that have no invoices yet. */
export async function unbilledRuns(ctx: Ctx) {
  assertCan(ctx, "payment.manage");
  return db.payrollRun.findMany({
    where: { organizationId: ctx.orgId, status: { in: runStatusesFrom("LOCKED") }, invoices: { none: {} } },
    include: { period: true },
    orderBy: [{ period: { year: "asc" } }, { period: { month: "asc" } }, { runNumber: "asc" }],
  });
}

/** Every client's billed / received / deducted / outstanding, across every invoice (optionally date-ranged). */
export async function receivablesSummary(ctx: Ctx, filter: { from?: string; to?: string } = {}) {
  assertCan(ctx, "client.view");
  const invoices = await listInvoices(ctx, filter);
  const today = d(iso(new Date()));
  const byClient = new Map<
    string,
    {
      clientName: string;
      billed: number;
      received: number;
      deducted: number;
      outstanding: number;
      overdue: number;
      invoices: number;
    }
  >();
  for (const inv of invoices) {
    if (inv.status === "CANCELLED" || inv.status === "DRAFT" || inv.status === "SUBMITTED") continue; // a draft is not yet a receivable
    const k = inv.clientId;
    const row = byClient.get(k) ?? {
      clientName: inv.client.name,
      billed: 0,
      received: 0,
      deducted: 0,
      outstanding: 0,
      overdue: 0,
      invoices: 0,
    };
    const balance = amountDue(figures(inv));
    row.billed = round2(row.billed + effectiveTotal(figures(inv))); // what was billed, once credit and debit notes are counted
    row.received = round2(row.received + num(inv.amountPaid));
    row.deducted = round2(row.deducted + num(inv.totalDeductions));
    row.outstanding = round2(row.outstanding + balance);
    if (balance > 0 && inv.dueDate < today) row.overdue = round2(row.overdue + balance);
    row.invoices += 1;
    byClient.set(k, row);
  }
  const rows = [...byClient.values()].sort((a, b) => b.outstanding - a.outstanding);
  return {
    invoices,
    rows,
    totals: {
      billed: round2(rows.reduce((a, r) => a + r.billed, 0)),
      received: round2(rows.reduce((a, r) => a + r.received, 0)),
      deducted: round2(rows.reduce((a, r) => a + r.deducted, 0)),
      outstanding: round2(rows.reduce((a, r) => a + r.outstanding, 0)),
      overdue: round2(rows.reduce((a, r) => a + r.overdue, 0)),
    },
  };
}

/** An invoice's money fields as numbers, for the note-aware balance rules. */
const figures = (inv: { totalAmount: unknown; totalDebits: unknown; totalCredits: unknown; amountPaid: unknown; totalDeductions: unknown }) => ({
  totalAmount: num(inv.totalAmount),
  totalDebits: num(inv.totalDebits),
  totalCredits: num(inv.totalCredits),
  amountPaid: num(inv.amountPaid),
  totalDeductions: num(inv.totalDeductions),
});

const balanceOf = (inv: { totalAmount: unknown; totalDebits: unknown; totalCredits: unknown; amountPaid: unknown; totalDeductions: unknown }) => round2(amountDue(figures(inv)));

export const receiptSchema = z.object({
  invoiceId: z.string().min(1),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  receivedDate: z.string().min(10),
  method: z.string().trim().optional(),
  reference: z.string().trim().optional(),
});

export async function recordReceipt(ctx: Ctx, raw: z.input<typeof receiptSchema>) {
  assertCan(ctx, "payment.manage");
  const v = receiptSchema.parse(raw);
  return db.$transaction(async (tx) => {
    const inv = await tx.clientInvoice.findFirst({ where: { id: v.invoiceId, organizationId: ctx.orgId } });
    if (!inv) throw new BusinessError("Invoice not found.");
    if (inv.status === "CANCELLED") throw new BusinessError("This invoice was cancelled.");
    if (inv.status === "DRAFT" || inv.status === "SUBMITTED") throw new BusinessError("This invoice has not been approved and posted yet, so nothing can be received against it.");
    const balance = balanceOf(inv);
    if (v.amount > balance + 0.01)
      throw new BusinessError(`Amount exceeds the outstanding balance of ₦${balance.toFixed(2)}.`);
    const receipt = await tx.clientReceipt.create({
      data: {
        organizationId: ctx.orgId,
        invoiceId: inv.id,
        clientId: inv.clientId,
        amount: v.amount,
        receivedDate: d(v.receivedDate),
        method: v.method || null,
        reference: v.reference || null,
        recordedBy: ctx.name,
      },
    });
    const amountPaid = round2(num(inv.amountPaid) + v.amount);
    await tx.clientInvoice.update({
      where: { id: inv.id },
      data: {
        amountPaid,
        status: amountPaid + num(inv.totalDeductions) >= effectiveTotal(figures(inv)) ? "PAID" : "PARTIALLY_PAID",
      },
    });
    await postArReceipt(ctx, tx, receipt, inv.invoiceNumber);
    await logAudit(
      ctx,
      {
        action: "CLIENT_RECEIPT_RECORD",
        entity: "ClientInvoice",
        entityId: inv.id,
        newValue: { amount: v.amount, receivedDate: v.receivedDate, reference: v.reference },
      },
      tx,
    );
    return receipt;
  });
}

export const deductionSchema = z.object({
  invoiceId: z.string().min(1),
  type: z.enum(["WITHHOLDING_TAX", "LEAVE_ALLOWANCE", "OTHER"]),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  reason: z.string().trim().min(10, "Give a documented justification (at least 10 characters)."),
  supportingDocument: z.string().trim().min(2, "A supporting document reference is required."),
});

/**
 * Records a deduction the client applied instead of paying in full — withholding tax, a leave-
 * allowance credit, or any other agreed amount — always with a reason and a supporting document
 * reference (WHT credit note number, correspondence reference, etc.), never silently.
 */
export async function recordDeduction(ctx: Ctx, raw: z.input<typeof deductionSchema>) {
  assertCan(ctx, "payment.manage");
  const v = deductionSchema.parse(raw);
  return db.$transaction(async (tx) => {
    const inv = await tx.clientInvoice.findFirst({ where: { id: v.invoiceId, organizationId: ctx.orgId } });
    if (!inv) throw new BusinessError("Invoice not found.");
    if (inv.status === "CANCELLED") throw new BusinessError("This invoice was cancelled.");
    if (inv.status === "DRAFT" || inv.status === "SUBMITTED") throw new BusinessError("This invoice has not been approved and posted yet, so nothing can be deducted from it.");
    const balance = balanceOf(inv);
    if (v.amount > balance + 0.01)
      throw new BusinessError(`Amount exceeds the outstanding balance of ₦${balance.toFixed(2)}.`);
    const deduction = await tx.clientInvoiceDeduction.create({
      data: {
        organizationId: ctx.orgId,
        invoiceId: inv.id,
        clientId: inv.clientId,
        type: v.type,
        amount: v.amount,
        reason: v.reason,
        supportingDocument: v.supportingDocument,
        recordedBy: ctx.name,
      },
    });
    const totalDeductions = round2(num(inv.totalDeductions) + v.amount);
    await tx.clientInvoice.update({
      where: { id: inv.id },
      data: {
        totalDeductions,
        status: num(inv.amountPaid) + totalDeductions >= effectiveTotal(figures(inv)) ? "PAID" : "PARTIALLY_PAID",
      },
    });
    await postArDeduction(ctx, tx, deduction, inv.invoiceNumber);
    await logAudit(
      ctx,
      {
        action: "CLIENT_INVOICE_DEDUCTION_RECORD",
        entity: "ClientInvoice",
        entityId: inv.id,
        newValue: { type: v.type, amount: v.amount, supportingDocument: v.supportingDocument },
        reason: v.reason,
      },
      tx,
    );
    return deduction;
  });
}

export async function cancelInvoice(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "payment.manage");
  if (!reason || reason.trim().length < 5)
    throw new BusinessError("Give a reason for cancelling this invoice.");
  const inv = await db.clientInvoice.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!inv) throw new BusinessError("Invoice not found.");
  if (inv.status === "DRAFT" || inv.status === "SUBMITTED") throw new BusinessError("This invoice has not been posted. Discard the draft instead of cancelling it.");
  if (num(inv.amountPaid) > 0 || num(inv.totalDeductions) > 0)
    throw new BusinessError("An invoice with payments or deductions against it cannot be cancelled.");
  if (num(inv.totalCredits) > 0 || num(inv.totalDebits) > 0)
    throw new BusinessError("An invoice with credit or debit notes against it cannot be cancelled.");
  if (inv.status === "CANCELLED") throw new BusinessError("This invoice is already cancelled.");
  // The status change and the reversing journal commit together, so a cancelled invoice never stays in the ledger.
  await db.$transaction(async (tx) => {
    await tx.clientInvoice.update({ where: { id }, data: { status: "CANCELLED", notes: reason } });
    await reverseInvoiceTax(tx, id);
    // dated today, or the invoice's own date if that is later: a reversal never comes before what it reverses
    await postArInvoiceCancellation(ctx, tx, inv, new Date(Math.max(new Date(new Date().toISOString().slice(0, 10)).getTime(), inv.invoiceDate.getTime())));
    await logAudit(ctx, { action: "CLIENT_INVOICE_CANCEL", entity: "ClientInvoice", entityId: id, reason }, tx);
  });
}
