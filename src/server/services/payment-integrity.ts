/**
 * Payment integrity (payroll controls P5; plan docs/plans/payroll-payment-integrity-p5.md).
 *
 *  - The approved FINGERPRINT: what was approved to be paid, taken at approval, checked at lock, when batches are made and when they are released.
 *  - The payment HOLD: duplicates and missing bank details raise exceptions that stop batches and release until someone who did not prepare or release the payroll writes why.
 *  - Per-payment OUTCOMES: PAID, FAILED or REJECTED with their evidence, and RETURNED for a paid salary the bank sends back; a batch and then the payroll are Paid only when nothing is
 *    outstanding, failed, rejected or returned. A failed payment
 *    can be tried again as a NEW payment; the failed one stays as it was and no longer counts once it has been replaced. If a replaced payment is then reported paid after all, it is
 *    recorded as paid and HOLDS the payroll, because the person may be paid twice.
 *    A REJECTED or RETURNED payment can be paid again only to bank details corrected through an approved change, by someone who did not ask for that change. For a returned one,
 *    not by whoever recorded the return either. A return posts nothing to the ledger.
 *
 * Nothing here moves money or changes pay. Detail rows hold ids only: never an account number, a name or an amount.
 */
import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { toKobo, koboToString, sumKobo } from "@/lib/money-exact";
import { isRunFrom, runStatusRank } from "@/lib/run-status";
import { fingerprintOf, fingerprintProblem, releaseProblem, type Fingerprint, type PayableLine } from "@/lib/payroll/payment-fingerprint";
import { holdReasonProblem, paymentExceptions, PAYMENT_EXCEPTION_LABEL, type CheckedLine, type PaymentExceptionCategory } from "@/lib/payroll/payment-exceptions";
import { evidencedPaid } from "@/lib/payroll/prepayment";
import { batchStateOf, canRetry, confirmsPaid, MIN_OUTCOME_REASON, outcomeAllowed, paidOutsideAllowed, payAgainProblem, type PaidTo, type PaymentOutcome, type TransactionState } from "@/lib/payroll/payment-outcome";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { payrollReviewRequired } from "./payroll-controls";
import { hashValue } from "./field-keys";
import { nextNumber } from "./numbering";
import { assertNotDemo } from "./demo-guard";
import { assertPrePaymentCertified } from "./prepayment-gate";
import { assertNoOpenCriticalFindings } from "./reconciliation-findings";
import { recordRunStatus } from "./run-status";

type Client = Tx | typeof db;
const NOT_FOUND_RUN = "Payroll run not found.";
const OUTSIDE_BANK_WAITING = "A request to record this payment as paid outside the bank is waiting. Approve or decline it first.";

/** Whether a request to record this payment as paid outside the bank is waiting: it may already have been paid that way, so it is not paid again. */
const outsideBankWaiting = async (client: Client, transactionId: string) => (await client.paymentOutsideBankRequest.count({ where: { transactionId, status: "REQUESTED" } })) > 0;

const RECORDED_THE_RETURN = "You recorded the return of this payment, so someone else has to pay it again.";
const recordedTheReturn = async (client: Client, transactionId: string, userId: string) => (await client.paymentOutcomeEvent.count({ where: { transactionId, outcome: "RETURNED", byUserId: userId } })) > 0;

// ─────────────────────────────── The approved fingerprint ───────────────────────────────

/** The payable lines of a payroll (net pay above zero), each with the company's keyed hash of the account number. */
export async function payableLinesOf(client: Client, orgId: string, runId: string): Promise<CheckedLine[]> {
  const records = await client.payrollRecord.findMany({ where: { runId, organizationId: orgId, netPay: { gt: 0 } }, select: { id: true, employeeId: true, netPay: true, bankName: true, accountNumber: true } });
  const out: CheckedLine[] = [];
  for (const r of records)
    out.push({ recordId: r.id, employeeId: r.employeeId, netKobo: toKobo(r.netPay), bankName: r.bankName, accountKey: (await hashValue(orgId, "BANK_ACCOUNT", r.accountNumber)) ?? "", accountNumber: r.accountNumber });
  return out;
}

const stripNumber = (l: CheckedLine): PayableLine => ({ recordId: l.recordId, employeeId: l.employeeId, netKobo: l.netKobo, bankName: l.bankName, accountKey: l.accountKey });

/** What is to be stored on the run when it is approved. */
export async function approvalFingerprint(client: Client, orgId: string, runId: string): Promise<{ data: { approvedFingerprint: string; approvedCount: number; approvedNet: string; approvedFingerprintAt: Date } }> {
  const f = fingerprintOf((await payableLinesOf(client, orgId, runId)).map(stripNumber));
  return { data: { approvedFingerprint: f.fingerprint, approvedCount: f.count, approvedNet: koboToString(f.netKobo), approvedFingerprintAt: new Date() } };
}

type RunFingerprintFields = { id: string; approvedFingerprint: string | null; approvedCount: number | null; approvedNet: Prisma.Decimal | string | number | null };

/** Records a refusal in the audit log (who tried, at which step, and why), with ids only. */
async function block(ctx: Ctx, runId: string, step: "lock" | "batches" | "release", reason: string, extra: Record<string, string | number> = {}) {
  await logAudit(ctx, { action: "PAYMENT_BLOCKED", entity: "PayrollRun", entityId: runId, newValue: { step, reason, ...extra } });
}

/** Refuses when the payroll is no longer what was approved. A payroll approved before P5 has no fingerprint and is not checked here. */
export async function assertMatchesApproval(ctx: Ctx, run: RunFingerprintFields, step: "lock" | "batches"): Promise<Fingerprint | null> {
  if (!run.approvedFingerprint || run.approvedCount === null || run.approvedNet === null) return null;
  const current = fingerprintOf((await payableLinesOf(db, ctx.orgId, run.id)).map(stripNumber));
  const problem = fingerprintProblem({ fingerprint: run.approvedFingerprint, count: run.approvedCount, netKobo: toKobo(run.approvedNet) }, current);
  if (problem) {
    await block(ctx, run.id, step, "PAYROLL_CHANGED_AFTER_APPROVAL", { approvedCount: run.approvedCount, currentCount: current.count });
    throw new BusinessError(problem);
  }
  return current;
}

// ─────────────────────────────── Standing payments ───────────────────────────────

/** The payments that stand for a payroll: every payment that has not been replaced by a retry. */
export async function standingTransactions(client: Client, orgId: string, runId: string) {
  return client.paymentTransaction.findMany({ where: { organizationId: orgId, batch: { runId }, retries: { none: {} } }, select: { id: true, batchId: true, amount: true, status: true, employeeId: true } });
}

/** The count and total of the standing payments, against what was approved. A payroll with no fingerprint (approved before P5) is not checked. */
export async function assertBatchesMatchApproval(ctx: Ctx, run: RunFingerprintFields) {
  if (!run.approvedFingerprint || run.approvedCount === null || run.approvedNet === null) return;
  const standing = await standingTransactions(db, ctx.orgId, run.id);
  const problem = releaseProblem({ fingerprint: run.approvedFingerprint, count: run.approvedCount, netKobo: toKobo(run.approvedNet) }, { count: standing.length, netKobo: sumKobo(standing.map((t) => toKobo(t.amount))) });
  if (problem) {
    await block(ctx, run.id, "release", "BATCHES_DO_NOT_MATCH_APPROVAL", { approvedCount: run.approvedCount, standingCount: standing.length });
    throw new BusinessError(problem);
  }
}

/** Recomputes a batch's status from the payments that stand in it. A batch whose every payment was replaced keeps the status it had. */
export async function settleBatch(tx: Tx, batchId: string) {
  const list = await tx.paymentTransaction.findMany({ where: { batchId, retries: { none: {} } }, select: { status: true } });
  if (!list.length) return;
  await tx.paymentBatch.update({ where: { id: batchId }, data: { status: batchStateOf(list.map((t) => t.status as TransactionState)) } });
}

/** Moves a Locked payroll to Paid once every standing payment is paid (and there is at least one batch). Returns whether it moved. */
export async function settleRun(tx: Tx, ctx: Ctx, runId: string): Promise<boolean> {
  const run = await tx.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true, type: true, periodId: true } });
  if (!run) return false;
  const batches = await tx.paymentBatch.count({ where: { runId } });
  const notPaid = await tx.paymentTransaction.count({ where: { batch: { runId }, retries: { none: {} }, status: { not: "PAID" } } });
  if (!batches || notPaid) return false;
  // Only a payroll still at Locked moves on to Paid. One that has already been tied out (Reconciled) keeps that status: its payment state now reads Paid,
  // and a payment must never take a payroll back a step.
  const moved = await tx.payrollRun.updateMany({ where: { id: runId, status: "LOCKED" }, data: { status: "PAID" } });
  if (moved.count === 1) await recordRunStatus(tx, ctx, { runId, from: "LOCKED", to: "PAID" });
  if (run.type === "REGULAR")
    // A period Finance has already closed stays closed.
    await tx.payrollPeriod.updateMany({ where: { id: run.periodId, status: { not: "CLOSED" } }, data: { status: "PAID" } });
  return moved.count === 1;
}

// ─────────────────────────────── The hold ───────────────────────────────

export async function openHoldsOf(client: Client, orgId: string, runId: string) {
  return client.paymentException.findMany({ where: { organizationId: orgId, runId, status: "OPEN", severity: "CRITICAL" }, orderBy: { key: "asc" } });
}

function holdMessage(categories: string[]): string {
  const labels = [...new Set(categories)].map((c) => PAYMENT_EXCEPTION_LABEL[c as PaymentExceptionCategory] ?? c);
  return `This payroll has a payment hold: ${labels.join("; ")}. Someone who did not prepare or release the payroll has to look at each one and write why it is fine before payments can go out.`;
}

/** Refuses while the payroll has an open critical exception. */
export async function assertNoHold(ctx: Ctx, runId: string, step: "batches" | "release") {
  const open = await openHoldsOf(db, ctx.orgId, runId);
  if (!open.length) return;
  await block(ctx, runId, step, "PAYMENT_HOLD", { open: open.length });
  throw new BusinessError(holdMessage(open.map((e) => e.category)));
}

/** Refuses to sign a payroll off (tie-out, or a waiver of it) while it has an open payment hold. */
export async function assertNoHoldForSignOff(orgId: string, runId: string, what: "tied out" | "waived", client: Client = db) {
  const open = await openHoldsOf(client, orgId, runId);
  if (open.length) throw new BusinessError(`This payroll has ${open.length} open payment hold${open.length === 1 ? "" : "s"}, so it cannot be ${what} yet. Release each on the Payment batches page first.`);
}

/**
 * Looks for duplicates and missing bank details, raises each new problem once, and refuses while any is open. Runs for EVERY payroll when its batches are made, whether or not it
 * has a fingerprint. A problem that was raised and resolved is never raised again.
 */
export async function raiseHolds(ctx: Ctx, runId: string, lines: readonly CheckedLine[]) {
  const found = paymentExceptions(lines);
  if (found.length) {
    const made = await db.paymentException.createMany({
      data: found.map((e) => ({ organizationId: ctx.orgId, runId, key: e.key, category: e.category, severity: e.severity, detail: { employeeIds: e.employeeIds, recordIds: e.recordIds }, raisedBy: ctx.name, raisedByUserId: ctx.userId })),
      skipDuplicates: true,
    });
    if (made.count)
      await logAudit(ctx, { action: "PAYMENT_HOLD_RAISED", entity: "PayrollRun", entityId: runId, newValue: { raised: made.count, categories: [...new Set(found.map((e) => e.category))] } });
  }
  await assertNoHold(ctx, runId, "batches");
}

export async function listPaymentExceptions(ctx: Ctx, runId: string) {
  assertCan(ctx, "payment.manage");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true } });
  if (!run) throw new BusinessError(NOT_FOUND_RUN);
  return db.paymentException.findMany({ where: { organizationId: ctx.orgId, runId }, orderBy: [{ status: "desc" }, { key: "asc" }] });
}

/** Every open hold in the company, for the payments screen. */
export async function listOpenHolds(ctx: Ctx) {
  assertCan(ctx, "payment.manage");
  return db.paymentException.findMany({ where: { organizationId: ctx.orgId, status: "OPEN", severity: "CRITICAL" }, include: { run: { select: { runNumber: true, period: { select: { name: true } } } } }, orderBy: [{ runId: "asc" }, { key: "asc" }] });
}

/**
 * A payment that had been replaced by trying it again is now reported paid. The record follows the bank, and the payroll is held until someone independent writes why.
 * Raised once for each such payment, in the same transaction as the outcome.
 */
async function holdIfReplaced(tx: Tx, ctx: Ctx, t: { id: string; employeeId: string; recordId: string; runId: string }) {
  const again = await tx.paymentTransaction.findMany({ where: { organizationId: ctx.orgId, retryOfId: t.id }, select: { id: true } });
  if (!again.length) return;
  const category: PaymentExceptionCategory = "REPLACED_PAYMENT_PAID";
  const made = await tx.paymentException.createMany({
    data: [{ organizationId: ctx.orgId, runId: t.runId, key: `${category}:${t.id}`, category, severity: "CRITICAL", detail: { employeeIds: [t.employeeId], recordIds: [t.recordId], transactionIds: [t.id, ...again.map((a) => a.id)] }, raisedBy: ctx.name, raisedByUserId: ctx.userId }],
    skipDuplicates: true,
  });
  if (made.count) await logAudit(ctx, { action: "PAYMENT_HOLD_RAISED", entity: "PayrollRun", entityId: t.runId, newValue: { raised: made.count, categories: [category] } }, tx);
}

/** Releases a hold with a written reason. Not by anyone who prepared, submitted or approved the payroll, or who released one of its batches. */
export async function resolvePaymentException(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "payment.manage");
  const ex = await db.paymentException.findFirst({ where: { id, organizationId: ctx.orgId }, include: { run: { select: { id: true, preparedByUserIds: true, submittedByUserId: true } } } });
  if (!ex) throw new BusinessError("Payment exception not found.");
  if (ex.status === "RESOLVED") throw new BusinessError("This exception is already resolved.");
  const problem = holdReasonProblem(reason);
  if (problem) throw new BusinessError(problem);
  if (ex.run.preparedByUserIds.includes(ctx.userId) || ex.run.submittedByUserId === ctx.userId)
    throw new BusinessError("You prepared or submitted this payroll, so someone else has to release this hold.");
  const released = await db.paymentBatch.count({ where: { runId: ex.runId, paidByUserId: ctx.userId } });
  if (released) throw new BusinessError("You released a payment batch of this payroll, so someone else has to release this hold.");
  await db.$transaction(async (tx) => {
    const done = await tx.paymentException.updateMany({
      where: { id, organizationId: ctx.orgId, status: "OPEN" },
      data: { status: "RESOLVED", resolvedBy: ctx.name, resolvedByUserId: ctx.userId, resolvedAt: new Date(), resolution: reason.trim() },
    });
    if (done.count !== 1) throw new BusinessError("This exception is already resolved.");
    await logAudit(ctx, { action: "PAYMENT_HOLD_RESOLVED", entity: "PaymentException", entityId: id, newValue: { runId: ex.runId, category: ex.category }, reason: reason.trim() }, tx);
  });
}

// ─────────────────────────────── Outcomes ───────────────────────────────

/**
 * One payment may become PAID only where its batch could be marked paid (docs/plans/mark-paid-gate.md): no open payment hold, no open critical finding, certified where the payroll is reconciled
 * before payment, and the payments still add up to what was approved. Ask BEFORE writing. Not asked for a replaced payment reported paid: that is recorded, and holds the payroll.
 */
export async function assertMayMarkPaid(ctx: Ctx, runId: string) {
  const run = await db.payrollRun.findFirstOrThrow({ where: { id: runId, organizationId: ctx.orgId } });
  await assertNoHold(ctx, runId, "release");
  await assertNoOpenCriticalFindings(ctx.orgId, runId);
  await assertPrePaymentCertified(ctx.orgId, run);
  await assertBatchesMatchApproval(ctx, run);
}

/** Where an outcome came from: the bank statement, the release of a whole batch, or a person marking it by hand with a reason. */
export type OutcomeSource = "BANK_STATEMENT" | "BATCH_RELEASE" | "MANUAL";

/** Whether a payment is PROVED paid: it stands paid and a bank statement line, or a person who gave the bank's own reference, says so (payroll controls P6). */
export async function isEvidenced(client: Client, transactionId: string): Promise<boolean> {
  const events = await client.paymentOutcomeEvent.findMany({ where: { transactionId }, select: { outcome: true, source: true, evidence: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return evidencedPaid(events);
}

/**
 * Gives one payment its outcome inside a transaction: checks the change is allowed, keeps the bank reference unique in the company, writes the history row, and settles the batch
 * and the payroll. Callers decide who may do it.
 */
export async function applyOutcome(
  tx: Tx,
  ctx: Ctx,
  txnId: string,
  outcome: PaymentOutcome,
  opts: { source: OutcomeSource; evidence?: string; reason?: string; outsideBank?: boolean },
) {
  const t = await tx.paymentTransaction.findFirst({ where: { id: txnId, organizationId: ctx.orgId }, select: { id: true, status: true, batchId: true, employeeId: true, recordId: true, batch: { select: { runId: true, run: { select: { status: true } } } } } });
  if (!t) throw new BusinessError("Payment not found.");
  const from = t.status as TransactionState;
  // a payment that is already paid (its batch was released) can be CONFIRMED by a bank statement line or by the bank's own reference: that adds evidence and changes nothing else
  const confirm = confirmsPaid(from, outcome);
  // only the two-person step for a payment made outside the bank turns a rejected payment into a paid one (paid-outside-bank.ts)
  const outside = !!opts.outsideBank && outcome === "PAID" && paidOutsideAllowed(from);
  if (!confirm && !outside && !outcomeAllowed(from, outcome)) throw new BusinessError(`A payment that is ${from.toLowerCase()} cannot be given the outcome ${outcome.toLowerCase()}.`);
  const evidence = (opts.evidence ?? "").trim();
  if (confirm) {
    if (opts.source === "MANUAL" && !evidence) throw new BusinessError("Give the bank's own reference to confirm that this payment was paid.");
    if (await isEvidenced(tx, t.id)) throw new BusinessError("This payment has already been confirmed paid.");
  }
  // the bank sent the money back: an archived payroll is reopened first, and the return needs a reference of its own
  const returned = outcome === "RETURNED";
  if (returned) {
    // nobody records the bank's return of their own salary: it makes the money owed to them again
    if (ctx.employeeId && ctx.employeeId === t.employeeId) throw new BusinessError("This is your own salary, so someone else has to record that the bank sent it back.");
    if (runStatusRank(t.batch.run.status) >= runStatusRank("ARCHIVED")) throw new BusinessError("This payroll is archived. Reopen the accounting period it was closed in, with a reason, to record the return.");
    if (!evidence) throw new BusinessError("Give the bank's reference for the return.");
  }
  if (evidence) {
    const used =
      (await tx.paymentTransaction.count({ where: { organizationId: ctx.orgId, bankReference: evidence, ...(returned ? {} : { id: { not: t.id } }) } })) +
      (await tx.paymentOutcomeEvent.count({ where: { organizationId: ctx.orgId, outcome: "RETURNED", evidence } }));
    if (used) throw new BusinessError(`The bank reference "${evidence}" is already used on another payment.`);
  }
  if (returned) {
    // what was sent and its first reference stay; the return's reference is in the history. Written only if still paid, so it is recorded once
    const moved = await tx.paymentTransaction.updateMany({ where: { id: t.id, organizationId: ctx.orgId, status: "PAID" }, data: { status: outcome } });
    if (moved.count !== 1) throw new BusinessError("This payment has changed since you opened it. Open it again.");
  } else await tx.paymentTransaction.update({ where: { id: t.id }, data: { status: outcome, ...(evidence ? { bankReference: evidence } : {}) } });
  await tx.paymentOutcomeEvent.create({
    data: { organizationId: ctx.orgId, transactionId: t.id, outcome, source: opts.source, evidence, reason: (opts.reason ?? "").trim(), byUserId: ctx.userId, by: ctx.name },
  });
  // read after the payment was written, which locks it: a retry made at the same moment is either seen here or refused
  if (outcome === "PAID") await holdIfReplaced(tx, ctx, { id: t.id, employeeId: t.employeeId, recordId: t.recordId, runId: t.batch.runId });
  if (!confirm) {
    await settleBatch(tx, t.batchId);
    if (outcome === "PAID") await settleRun(tx, ctx, t.batch.runId);
  }
  await logAudit(ctx, { action: "PAYMENT_OUTCOME_RECORDED", entity: "PaymentTransaction", entityId: t.id, newValue: { outcome, source: opts.source, batchId: t.batchId, from } }, tx);
}

/** Marks one payment PAID, FAILED, REJECTED or RETURNED by hand: needs a written reason, and not from the person who released its batch. A bank statement goes through `reconcileBatch`. */
export async function recordPaymentOutcome(ctx: Ctx, transactionId: string, outcome: PaymentOutcome, opts: { reason?: string; evidence?: string } = {}) {
  assertCan(ctx, "payment.manage");
  const t = await db.paymentTransaction.findFirst({ where: { id: transactionId, organizationId: ctx.orgId }, select: { id: true, status: true, batch: { select: { paidByUserId: true, runId: true } }, _count: { select: { retries: true } } } });
  if (!t) throw new BusinessError("Payment not found.");
  if ((opts.reason ?? "").trim().length < MIN_OUTCOME_REASON) throw new BusinessError("Write the reason for marking this payment by hand.");
  if (t.batch.paidByUserId && t.batch.paidByUserId === ctx.userId) throw new BusinessError("You released this batch, so someone else has to record this outcome.");
  if (outcome === "PAID" && outcomeAllowed(t.status as TransactionState, outcome)) {
    await assertNotDemo(ctx.orgId, "recording a payment as paid"); // as Mark paid; a replaced payment too
    if (!t._count.retries) await assertMayMarkPaid(ctx, t.batch.runId);
  }
  await db.$transaction((tx) => applyOutcome(tx, ctx, transactionId, outcome, { source: "MANUAL", evidence: opts.evidence, reason: opts.reason }));
}

/** Confirms a payment ALREADY marked paid with the bank's own reference, which is proof. It never marks a waiting payment paid. */
export async function confirmPaymentPaid(ctx: Ctx, transactionId: string, opts: { reason: string; evidence: string }) {
  assertCan(ctx, "payment.manage");
  const t = await db.paymentTransaction.findFirst({ where: { id: transactionId, organizationId: ctx.orgId }, select: { status: true } });
  if (!t) throw new BusinessError("Payment not found.");
  if (t.status !== "PAID") throw new BusinessError("Only a payment already marked paid can be confirmed with the bank's reference.");
  await recordPaymentOutcome(ctx, transactionId, "PAID", opts);
}

/**
 * What the payments screen offers to confirm with the bank's own reference (docs/plans/statement-upload-proof.md): paid payments not yet proved, on a payroll that has to be proved after
 * payment. `problem` says why this person may not: the same rule recordPaymentOutcome applies.
 */
export async function paymentConfirmOptions(ctx: Ctx, transactionIds: string[]): Promise<Record<string, { problem: string | null }>> {
  assertCan(ctx, "payment.manage");
  const out: Record<string, { problem: string | null }> = {};
  if (!(await payrollReviewRequired(ctx.orgId))) return out;
  const list = await db.paymentTransaction.findMany({
    where: { id: { in: transactionIds }, organizationId: ctx.orgId, status: "PAID", retries: { none: {} } },
    include: {
      batch: { select: { paidByUserId: true, run: { select: { approvedFingerprint: true } } } },
      outcomeEvents: { select: { outcome: true, source: true, evidence: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  for (const t of list) {
    if (!t.batch.run.approvedFingerprint || evidencedPaid(t.outcomeEvents)) continue;
    out[t.id] = { problem: t.batch.paidByUserId === ctx.userId ? "You released this batch, so someone else has to confirm it, or load the bank statement." : null };
  }
  return out;
}

type Rejected = PaidTo & { status: string; employeeId: string; batch: { run: { createdAt: Date } } };

/** For a REJECTED or RETURNED payment: where it could be paid again (the employee's current details, approved), or why it cannot yet. */
async function correctedDetails(client: Client, ctx: Ctx, t: Rejected): Promise<{ problem: string } | { problem: null; to: PaidTo; changeRequestId: string }> {
  const e = await client.employee.findFirst({ where: { id: t.employeeId, organizationId: ctx.orgId }, select: { bankName: true, accountNumber: true, accountName: true } });
  if (!e) return { problem: "Employee not found." };
  const changes = await client.employeeChangeRequest.findMany({
    where: { organizationId: ctx.orgId, employeeId: t.employeeId, kind: "BANK", status: "APPROVED" },
    select: { id: true, proposed: true, requestedByUserId: true, decidedAt: true },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
  });
  const latest = changes[0];
  // whoever asked for the change now on the record, or for any change approved since this payroll was started
  const requesterIds = changes.filter((c, i) => i === 0 || (c.decidedAt && c.decidedAt >= t.batch.run.createdAt)).map((c) => c.requestedByUserId);
  const problem = payAgainProblem({
    rejected: { bankName: t.bankName, accountNumber: t.accountNumber, accountName: t.accountName },
    current: e,
    approved: latest ? (latest.proposed as PaidTo) : null,
    requesterIds,
    userId: ctx.userId,
    returned: t.status === "RETURNED",
  });
  if (problem !== null) return { problem };
  // no problem means there is an approved change: payAgainProblem refuses without one
  return { problem: null, to: e, changeRequestId: latest!.id };
}

/** What the payments screen shows beside each rejected or returned payment not yet paid again: the account it would go to (last four digits), or why it cannot yet. */
export async function payAgainOptions(ctx: Ctx, transactionIds: string[]): Promise<Record<string, { accountLast4: string } | { problem: string }>> {
  assertCan(ctx, "payment.manage");
  const list = await db.paymentTransaction.findMany({ where: { id: { in: transactionIds }, organizationId: ctx.orgId, status: { in: ["REJECTED", "RETURNED"] }, retries: { none: {} } }, include: { batch: { select: { run: { select: { createdAt: true } } } } } });
  const out: Record<string, { accountLast4: string } | { problem: string }> = {};
  for (const t of list) {
    if (await outsideBankWaiting(db, t.id)) {
      out[t.id] = { problem: OUTSIDE_BANK_WAITING };
      continue;
    }
    if (t.status === "RETURNED" && (await recordedTheReturn(db, t.id, ctx.userId))) {
      out[t.id] = { problem: RECORDED_THE_RETURN };
      continue;
    }
    const found = await correctedDetails(db, ctx, t);
    out[t.id] = found.problem === null ? { accountLast4: (found.to.accountNumber ?? "").slice(-4) } : { problem: found.problem };
  }
  return out;
}

/**
 * Pays again: a NEW payment in a NEW batch for that person only; the old one stays as it was. A FAILED payment goes to the same account. A REJECTED or RETURNED one goes only to
 * corrected, approved bank details. The locked payroll is not changed either way.
 */
export async function retryPayment(ctx: Ctx, transactionId: string) {
  assertCan(ctx, "payment.manage");
  const t = await db.paymentTransaction.findFirst({ where: { id: transactionId, organizationId: ctx.orgId }, include: { batch: { include: { run: { select: { id: true, status: true, createdAt: true } } } }, retries: { select: { id: true }, take: 1 } } });
  if (!t) throw new BusinessError("Payment not found.");
  const corrected = t.status === "REJECTED" || t.status === "RETURNED";
  if (!corrected && !canRetry(t.status as TransactionState)) throw new BusinessError("Only a failed payment can be tried again, or a rejected or returned one once its bank details have been corrected.");
  if (t.status === "RETURNED" && (await recordedTheReturn(db, t.id, ctx.userId))) throw new BusinessError(RECORDED_THE_RETURN);
  if (t.retries.length) throw new BusinessError("This payment has already been tried again.");
  if (!isRunFrom(t.batch.run.status, "LOCKED")) throw new BusinessError("Payments can only be tried again for a locked payroll.");
  await assertNoHold(ctx, t.batch.runId, "release");
  return db.$transaction(async (tx) => {
    // the checks above were read before this transaction. Writing the old payment locks it, so one being recorded as paid (or paid again) right now is waited for and then refused
    const still = await tx.paymentTransaction.updateMany({ where: { id: t.id, organizationId: ctx.orgId, status: t.status }, data: { status: t.status } });
    if (still.count !== 1 || (await tx.paymentTransaction.count({ where: { retryOfId: t.id } }))) throw new BusinessError("This payment has changed since you opened it: only a failed payment that has not been tried again can be tried again. Open it again.");
    // read after the lock, so a request made at the same moment is either seen here or refused
    if (await outsideBankWaiting(tx, t.id)) throw new BusinessError(OUTSIDE_BANK_WAITING);
    const fix = corrected ? await correctedDetails(tx, ctx, t) : null;
    if (fix && fix.problem !== null) throw new BusinessError(fix.problem);
    const to: PaidTo = fix && fix.problem === null ? fix.to : t;
    const batchNumber = await nextNumber(tx, ctx.orgId, "PAYMENT_BATCH");
    const b = await tx.paymentBatch.create({ data: { organizationId: ctx.orgId, runId: t.batch.runId, batchNumber, bankName: fix ? to.bankName ?? "UNKNOWN BANK" : t.batch.bankName, totalAmount: t.amount, count: 1, createdBy: ctx.name } });
    const created = await tx.paymentTransaction.create({
      data: {
        organizationId: ctx.orgId, batchId: b.id, recordId: t.recordId, employeeId: t.employeeId, amount: t.amount, bankName: to.bankName, accountNumber: to.accountNumber, accountName: to.accountName,
        payingBankId: t.payingBankId, retryOfId: t.id,
      },
    });
    await logAudit(ctx, { action: "PAYMENT_RETRY", entity: "PaymentTransaction", entityId: created.id, newValue: { retryOf: t.id, batchId: b.id, runId: t.batch.runId, ...(fix && fix.problem === null ? { after: t.status, changeRequestId: fix.changeRequestId } : {}) } }, tx);
    return created;
  });
}
