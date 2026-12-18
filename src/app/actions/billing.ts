"use server";
import { actFor } from "./_run";
import * as billing from "@/server/services/billing";
import { BusinessError } from "@/server/services/_base";
const act = actFor("billing.ts");

type V = Record<string, unknown>;

const PATHS = ["/finance/invoices"];

export async function submitInvoiceAction(id: string) {
  return act("payment.manage", async (ctx) => {
    await billing.submitInvoice(ctx, id);
    return { message: "Submitted. Someone else has to approve it before it is posted." };
  }, PATHS);
}

export async function approveInvoiceAction(id: string) {
  return act("invoice.approve", async (ctx) => {
    const inv = await billing.approveInvoice(ctx, id);
    return { message: `Approved and posted as ${inv.invoiceNumber}.`, redirectTo: `/finance/invoices/${id}` };
  }, PATHS);
}

export async function rejectInvoiceAction(id: string, note?: string) {
  return act("invoice.approve", async (ctx) => {
    await billing.rejectInvoice(ctx, id, note ?? "");
    return { message: "Sent back to the preparer." };
  }, PATHS);
}

export async function discardDraftAction(id: string, reason?: string) {
  return act("payment.manage", async (ctx) => {
    await billing.discardDraft(ctx, id, reason ?? "");
    return { message: "Draft discarded. The payroll run can be invoiced again.", redirectTo: "/finance/invoices" };
  }, PATHS);
}

export async function markInvoiceSentAction(id: string, via?: string) {
  return act("payment.manage", async (ctx) => {
    await billing.markInvoiceSent(ctx, id, via ?? "");
    return { message: "Recorded as sent." };
  }, PATHS);
}

export async function setInvoiceApprovalRequiredAction(required: boolean) {
  return act("period.approve", async (ctx) => {
    await billing.setInvoiceApprovalRequired(ctx, required);
    return { message: required ? "Invoices are now generated as drafts that a second person approves." : "Invoices post as soon as they are generated." };
  }, PATHS);
}

export async function generateInvoicesAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      const invoices = await billing.generateInvoices(ctx, String(v.runId), {
        // blank = the rate in force from the tax engine; a number (even 0) is a rate typed for this run
        vatPct: v.vatPct !== undefined && v.vatPct !== null && String(v.vatPct).trim() !== "" ? Number(v.vatPct) : undefined,
        whtPct: v.whtPct !== undefined && v.whtPct !== null && String(v.whtPct).trim() !== "" ? Number(v.whtPct) : undefined,
        // blank = each contract's billing rule; a number is a split typed for this whole run
        directChargePct: v.directChargePct !== undefined && v.directChargePct !== null && String(v.directChargePct).trim() !== "" ? Number(v.directChargePct) : undefined,
        indirectChargePct: v.indirectChargePct !== undefined && v.indirectChargePct !== null && String(v.indirectChargePct).trim() !== "" ? Number(v.indirectChargePct) : undefined,
      });
      return { message: `${invoices.length} invoice(s) generated.` };
    },
    PATHS,
  );
}

export async function recordReceiptAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      await billing.recordReceipt(ctx, v as never);
      return { message: "Receipt recorded." };
    },
    PATHS,
  );
}

export async function recordDeductionAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      await billing.recordDeduction(ctx, v as never);
      return { message: "Deduction recorded." };
    },
    PATHS,
  );
}

export async function cancelInvoiceAction(id: string, reason?: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await billing.cancelInvoice(ctx, id, reason ?? "");
      return { message: "Invoice cancelled." };
    },
    PATHS,
  );
}

export async function createAttendanceInvoiceAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      const blank = (x: unknown) => x === undefined || x === null || String(x).trim() === "";
      const inv = await billing.createAttendanceInvoice(ctx, {
        clientId: String(v.clientId ?? ""),
        month: String(v.month ?? ""),
        invoiceDate: blank(v.invoiceDate) ? undefined : String(v.invoiceDate),
        vatPct: blank(v.vatPct) ? undefined : Number(v.vatPct),
        whtPct: blank(v.whtPct) ? undefined : Number(v.whtPct),
      });
      return {
        message: inv.status === "DRAFT" ? "Saved as a draft. Submit it for approval from the invoice." : `Posted as ${inv.invoiceNumber}.`,
        redirectTo: `/finance/invoices/${inv.id}`,
      };
    },
    PATHS,
  );
}

export async function createManualInvoiceAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      let lines: unknown;
      try {
        lines = JSON.parse(String(v.linesJson ?? "[]"));
      } catch {
        throw new BusinessError("The invoice lines could not be read. Reload the page and try again.");
      }
      const blank = (x: unknown) => x === undefined || x === null || String(x).trim() === "";
      const inv = await billing.createManualInvoice(ctx, {
        contractId: String(v.contractId ?? ""),
        invoiceDate: String(v.invoiceDate ?? ""),
        billingMonth: String(v.billingMonth ?? ""),
        reason: String(v.reason ?? ""),
        lines: lines as never,
        // blank = the rate in force from the tax engine; a number (even 0) is a rate typed for this invoice
        vatPct: blank(v.vatPct) ? undefined : Number(v.vatPct),
        whtPct: blank(v.whtPct) ? undefined : Number(v.whtPct),
      });
      return {
        message: inv.status === "DRAFT" ? "Saved as a draft. Submit it for approval from the invoice." : `Posted as ${inv.invoiceNumber}.`,
        redirectTo: `/finance/invoices/${inv.id}`,
      };
    },
    PATHS,
  );
}
