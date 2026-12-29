/**
 * Paid outside the bank (docs/plans/cancel-payment.md, part A). A payment the bank REJECTED or RETURNED, where the person is owed and was paid by cheque, cash or a separate transfer:
 * one person with the payment right asks, giving the reference and a reason; a DIFFERENT person who can approve payroll approves. Nobody does either for their own pay, and whoever
 * prepared or submitted the payroll does not approve (they may still decline, which records no payment).
 * Approval passes the same checks as Mark paid, and the reference becomes the payment's proof. While a request waits, the payment cannot be paid again.
 *
 * Nothing here moves money or changes pay. The audit log holds ids only: never the reference, the reason, a name, an account or an amount.
 */
import { paidOutsideAllowed, MIN_OUTCOME_REASON, type TransactionState } from "@/lib/payroll/payment-outcome";
import { can } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { assertNotDemo } from "./demo-guard";
import { applyOutcome, assertMayMarkPaid } from "./payment-integrity";

const NOT_FOUND = "Payment not found.";
const NO_REQUEST = "Request not found.";
const OWN_PAY = "This is your own pay, so someone else has to do it.";
const DECIDED = "This request has already been decided.";

/** One person does not do two steps on the same payroll: whoever made it up or sent it for approval does not also approve a payment of it recorded by hand. */
const madeThePayroll = (run: { preparedByUserIds: string[]; submittedByUserId: string | null }, userId: string) => run.preparedByUserIds.includes(userId) || run.submittedByUserId === userId;

/** Locks the payment row, so that a retry or another decision made at the same moment is waited for; then reads it. */
async function lockPayment(tx: Tx, orgId: string, id: string) {
  const t = await tx.paymentTransaction.findFirst({ where: { id, organizationId: orgId }, select: { id: true, status: true } });
  if (!t) throw new BusinessError(NOT_FOUND);
  await tx.paymentTransaction.updateMany({ where: { id, organizationId: orgId, status: t.status }, data: { status: t.status } });
  const now = await tx.paymentTransaction.findFirstOrThrow({ where: { id, organizationId: orgId }, select: { status: true, employeeId: true, batch: { select: { runId: true } }, _count: { select: { retries: true } } } });
  return { status: now.status as TransactionState, employeeId: now.employeeId, runId: now.batch.runId, retried: now._count.retries > 0 };
}

function assertStillOpen(t: { status: TransactionState; retried: boolean }) {
  if (!paidOutsideAllowed(t.status)) throw new BusinessError("Only a rejected payment, or one sent back by the bank, can be recorded as paid outside the bank.");
  if (t.retried) throw new BusinessError("This payment has already been paid again.");
}

export async function requestPaidOutsideBank(ctx: Ctx, transactionId: string, input: { reference: string; reason: string }) {
  assertCan(ctx, "payment.manage");
  const reference = (input.reference ?? "").trim();
  const reason = (input.reason ?? "").trim();
  if (!reference || reference.length > 200) throw new BusinessError("Give the cheque, receipt or transfer reference (up to 200 characters).");
  if (reason.length < MIN_OUTCOME_REASON || reason.length > 1000) throw new BusinessError("Write why it was paid outside the bank.");
  return db.$transaction(async (tx) => {
    const t = await lockPayment(tx, ctx.orgId, transactionId);
    if (ctx.employeeId && ctx.employeeId === t.employeeId) throw new BusinessError(OWN_PAY);
    assertStillOpen(t);
    const live = await tx.paymentOutsideBankRequest.findFirst({ where: { transactionId, live: true }, select: { status: true } });
    if (live?.status === "APPROVED") throw new BusinessError("This payment was already settled outside the bank once. Pay it again to corrected bank details instead.");
    if (live) throw new BusinessError("A request for this payment is already waiting.");
    const used =
      (await tx.paymentTransaction.count({ where: { organizationId: ctx.orgId, bankReference: reference, id: { not: transactionId } } })) +
      (await tx.paymentOutsideBankRequest.count({ where: { organizationId: ctx.orgId, reference, live: true } }));
    if (used) throw new BusinessError(`The reference "${reference}" is already used on another payment.`);
    const made = await tx.paymentOutsideBankRequest.create({ data: { organizationId: ctx.orgId, transactionId, reference, reason, requestedBy: ctx.name, requestedByUserId: ctx.userId } });
    await logAudit(ctx, { action: "PAYMENT_OUTSIDE_BANK_REQUESTED", entity: "PaymentTransaction", entityId: transactionId, newValue: { requestId: made.id } }, tx);
    return made;
  });
}

/** The request of this company, waiting, and not this person's own asking. */
async function waitingRequest(ctx: Ctx, requestId: string) {
  const r = await db.paymentOutsideBankRequest.findFirst({ where: { id: requestId, organizationId: ctx.orgId }, include: { transaction: { select: { batch: { select: { runId: true, run: { select: { preparedByUserIds: true, submittedByUserId: true } } } } } } } });
  if (!r) throw new BusinessError(NO_REQUEST);
  if (r.status !== "REQUESTED") throw new BusinessError(DECIDED);
  if (r.requestedByUserId === ctx.userId) throw new BusinessError("You asked for it, so someone else has to approve or decline it.");
  return r;
}

/** Marks the request decided, once: a second decision made at the same moment finds it no longer waiting. */
async function decide(tx: Tx, ctx: Ctx, requestId: string, data: { status: "APPROVED" | "DECLINED"; live?: null; decisionNote?: string }) {
  const done = await tx.paymentOutsideBankRequest.updateMany({
    where: { id: requestId, organizationId: ctx.orgId, status: "REQUESTED" },
    data: { ...data, decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: new Date() },
  });
  if (done.count !== 1) throw new BusinessError(DECIDED);
}

export async function approvePaidOutsideBank(ctx: Ctx, requestId: string) {
  assertCan(ctx, "payroll.approve");
  const r = await waitingRequest(ctx, requestId);
  if (madeThePayroll(r.transaction.batch.run, ctx.userId)) throw new BusinessError("You prepared or submitted this payroll, so someone else has to approve this payment.");
  // the same checks as Mark paid, asked before anything is written
  await assertNotDemo(ctx.orgId, "recording a payment as paid");
  await assertMayMarkPaid(ctx, r.transaction.batch.runId);
  await db.$transaction(async (tx) => {
    const t = await lockPayment(tx, ctx.orgId, r.transactionId);
    if (ctx.employeeId && ctx.employeeId === t.employeeId) throw new BusinessError(OWN_PAY);
    await decide(tx, ctx, r.id, { status: "APPROVED" });
    assertStillOpen(t);
    await applyOutcome(tx, ctx, r.transactionId, "PAID", { source: "MANUAL", evidence: r.reference, reason: r.reason, outsideBank: true });
    await logAudit(ctx, { action: "PAYMENT_OUTSIDE_BANK_APPROVED", entity: "PaymentTransaction", entityId: r.transactionId, newValue: { requestId: r.id, requestedByUserId: r.requestedByUserId } }, tx);
  });
}

export async function declinePaidOutsideBank(ctx: Ctx, requestId: string, note: string) {
  assertCan(ctx, "payroll.approve");
  const r = await waitingRequest(ctx, requestId);
  const why = (note ?? "").trim();
  if (!why || why.length > 1000) throw new BusinessError("Give the reason for declining.");
  await db.$transaction(async (tx) => {
    await decide(tx, ctx, r.id, { status: "DECLINED", live: null, decisionNote: why });
    await logAudit(ctx, { action: "PAYMENT_OUTSIDE_BANK_DECLINED", entity: "PaymentTransaction", entityId: r.transactionId, newValue: { requestId: r.id } }, tx);
  });
}

/** `canDecide`: may decline it; `canApprove`: may also approve it. */
export type PaidOutsideOption = { canAsk: boolean; request: { id: string; reference: string; reason: string; requestedBy: string; canDecide: boolean; canApprove: boolean } | null };

/** What the payments screen shows beside each rejected or returned payment not yet paid again. A payment with nothing to offer is left out. */
export async function paidOutsideBankOptions(ctx: Ctx, transactionIds: string[]): Promise<Record<string, PaidOutsideOption>> {
  const asks = can(ctx.role, "payment.manage");
  const decides = can(ctx.role, "payroll.approve");
  if (!asks && !decides) return {};
  const list = await db.paymentTransaction.findMany({
    where: { id: { in: transactionIds }, organizationId: ctx.orgId, status: { in: ["REJECTED", "RETURNED"] }, retries: { none: {} } },
    select: { id: true, employeeId: true, outsideBankRequests: { where: { live: true } }, batch: { select: { run: { select: { preparedByUserIds: true, submittedByUserId: true } } } } },
  });
  const out: Record<string, PaidOutsideOption> = {};
  for (const t of list) {
    if (ctx.employeeId && ctx.employeeId === t.employeeId) continue;
    const r = t.outsideBankRequests.find((x) => x.status === "REQUESTED");
    const settledOnce = t.outsideBankRequests.some((x) => x.status === "APPROVED");
    const canDecide = !!r && decides && r.requestedByUserId !== ctx.userId;
    out[t.id] = {
      canAsk: asks && !r && !settledOnce,
      request: r ? { id: r.id, reference: r.reference, reason: r.reason, requestedBy: r.requestedBy, canDecide, canApprove: canDecide && !madeThePayroll(t.batch.run, ctx.userId) } : null,
    };
  }
  return out;
}
