/**
 * The three-way tie-out of a payroll, and its payment state (payroll governance step 2, docs/plans/payroll-governance-plan.md).
 *
 * A payroll is TIED OUT when three figures are equal to the kobo: the net pay on the payslips, the net salaries payable posted to the ledger for that payroll,
 * and the net pay in the bank payments made from it. Only then does it become Reconciled. This is the ONLY code that may set a payroll to Reconciled
 * (tests/unit/tie-out-guard.test.ts reads the source to make sure), so nothing else, and no waiver, can stand in for it.
 *
 * Not to be confused with the sign-off of the comparison with the previous payroll (`reconciledAt`, payroll-controls.ts) or with matching payments to a
 * bank statement (`reconcileBatch`, payments.ts).
 *
 * The payment state is worked out from the payroll's payment batches every time; it is never stored.
 *
 * Since 2026-12-24 (founder; docs/plans/tie-out-needs-payment.md) a payroll is also not tied out until every payment that stands is marked paid. Demo companies, which can
 * never mark a batch paid, are the exception.
 */
import type { Ctx } from "@/lib/auth/context";
import { koboToString, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { batchStateOf, type TransactionState } from "@/lib/payroll/payment-outcome";
import { derivePaymentState, type PaymentState } from "@/lib/payroll/payment-state";
import { compareTieOut, type TieOutResult } from "@/lib/payroll/tie-out";
import { isRunFrom, runStatusRank } from "@/lib/run-status";
import { evidencedPaid, fileProblem, lineProblems, prePaymentCertifierProblem, type OutcomeLike } from "@/lib/payroll/prepayment";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { recordRunStatus } from "./run-status";
import { assertNoOpenCriticalFindings } from "./reconciliation-findings";
import { completeWaiverFollowUps } from "./reconciliation-follow-up";
import { payrollReviewRequired } from "./payroll-controls";
import { payrollControlStaff } from "./payroll-staff";
import { assertMatchesApproval, assertNoHoldForSignOff, openHoldsOf } from "./payment-integrity";
import { twoStageApplies } from "./prepayment-gate";
import { canMarkBatchesPaid } from "./demo-guard";

const NOT_FOUND = "Payroll run not found.";
const naira = (k: Kobo) => `₦${koboToString(k)}`;

export type TieOutFigureSet = {
  runId: string;
  status: string;
  /** Whole kobo. */
  payslips: Kobo;
  ledger: Kobo | null;
  bank: Kobo | null;
  result: TieOutResult;
  /** Everything that stops the tie-out being recorded, in plain words. Empty when it can be recorded. */
  problems: string[];
  /** The part of `problems` that is damaged data (batch totals that do not equal the payments inside them) rather than a difference between the figures: it cannot be waived. */
  structural: string[];
};

/** The three figures for one payroll of this company, read now. Nothing is stored. */
export async function tieOutFigures(orgId: string, runId: string, client: Tx | typeof db = db, opts: { evidenced?: boolean } = {}): Promise<TieOutFigureSet> {
  const run = await client.payrollRun.findFirst({ where: { id: runId, organizationId: orgId }, select: { id: true, status: true } });
  if (!run) throw new BusinessError(NOT_FOUND);

  const records = await client.payrollRecord.findMany({ where: { runId, organizationId: orgId }, select: { netPay: true } });
  const payslips = sumKobo(records.map((r) => toKobo(r.netPay)));

  const problems: string[] = [];
  const structural: string[] = [];

  // The ledger: net salaries payable (head NET_PAY) on the journal posted for this payroll. A reversed journal no longer carries it.
  const journal = await client.journalEntry.findFirst({
    where: { runId, organizationId: orgId },
    select: { lines: { where: { headCode: "NET_PAY" }, select: { debit: true, credit: true } }, reversedBy: { select: { id: true } } },
  });
  let ledger: Kobo | null = null;
  if (!journal) problems.push("This payroll has not been posted to the ledger.");
  else if (journal.reversedBy) problems.push("The ledger journal for this payroll has been reversed, so the ledger no longer carries it.");
  else ledger = sumKobo(journal.lines.map((l) => (toKobo(l.credit) - toKobo(l.debit)) as Kobo));

  // The bank: what the payment batches instruct to be paid.
  const batches = await client.paymentBatch.findMany({
    where: { runId, organizationId: orgId },
    select: { totalAmount: true, transactions: { select: { id: true, amount: true, status: true, retries: { select: { id: true }, take: 1 } } } },
  });
  let bank: Kobo | null = null;
  if (!batches.length) problems.push("No payment batches have been made for this payroll yet, so there is no bank figure to compare.");
  else {
    // a failed payment that was tried again is replaced by the new one: only the payments that stand count, so the retry is not counted twice
    const standing = batches.flatMap((b) => b.transactions.filter((t) => t.retries.length === 0));
    const replaced = batches.flatMap((b) => b.transactions.filter((t) => t.retries.length > 0));
    bank = sumKobo(standing.map((t) => toKobo(t.amount)));
    if (opts.evidenced) {
      // after payment (payroll controls P6): the bank figure is what is PROVED paid, not what was instructed. A payment marked paid with its batch is not proof.
      const events = await client.paymentOutcomeEvent.findMany({ where: { transactionId: { in: standing.map((t) => t.id) } }, select: { transactionId: true, outcome: true, source: true, evidence: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
      const byTxn = new Map<string, OutcomeLike[]>();
      for (const e of events) byTxn.set(e.transactionId, [...(byTxn.get(e.transactionId) ?? []), e]);
      const notPaid = standing.filter((t) => t.status !== "PAID");
      const unproved = standing.filter((t) => t.status === "PAID" && !evidencedPaid(byTxn.get(t.id) ?? []));
      if (notPaid.length) problems.push(`${notPaid.length} payment${notPaid.length === 1 ? " is" : "s are"} still outstanding, failed or rejected, so the payroll cannot be reconciled after payment yet.`);
      if (unproved.length)
        problems.push(`${unproved.length} paid payment${unproved.length === 1 ? " has" : "s have"} no bank evidence yet: load the bank statement, or confirm each with the bank's own reference. Marking a batch paid is not evidence.`);
      const proved = standing.filter((t) => !notPaid.includes(t) && !unproved.includes(t));
      if (notPaid.length || unproved.length) bank = null;
      else bank = sumKobo(proved.map((t) => toKobo(t.amount)));
    }
    const standingTotal = sumKobo(standing.map((t) => toKobo(t.amount)));
    const headers = (sumKobo(batches.map((b) => toKobo(b.totalAmount))) - sumKobo(replaced.map((t) => toKobo(t.amount)))) as Kobo;
    if (headers !== standingTotal) {
      const damaged = `The payment batch totals (${naira(headers)}) do not equal the payments inside them (${naira(standingTotal)}).`;
      problems.push(damaged);
      structural.push(damaged);
    }
  }

  const result = compareTieOut({ payslips, ledger, bank });
  for (const d of result.differences) problems.push(`The ${d.between} differ by ${naira(Math.abs(d.amount) as Kobo)}.`);
  return { runId, status: run.status, payslips, ledger, bank, result, problems, structural };
}

/** Whether a bank payment file has been made for the payroll, and the state of its batches. */
export async function paymentStateOfRun(orgId: string, runId: string, client: Tx | typeof db = db): Promise<PaymentState> {
  const run = await client.payrollRun.findFirst({ where: { id: runId, organizationId: orgId }, select: { id: true } });
  if (!run) throw new BusinessError(NOT_FOUND);
  const [batches, files] = await Promise.all([
    client.paymentBatch.findMany({ where: { runId, organizationId: orgId }, select: { status: true, transactions: { select: { status: true, retries: { select: { id: true }, take: 1 } } } } }),
    client.paymentFileExport.count({ where: { runId, organizationId: orgId } }),
  ]);
  // Trying a payment again does not recalculate the old batch's status, so a batch that holds a replaced payment is judged by the payments still standing in it.
  // One with none left drops out: the retry's batch speaks for it.
  const standing = batches.flatMap((b) => {
    const left = b.transactions.filter((t) => t.retries.length === 0);
    if (!left.length) return [];
    return [{ status: left.length === b.transactions.length ? b.status : batchStateOf(left.map((t) => t.status as TransactionState)) }];
  });
  return derivePaymentState({ batches: standing, fileExported: files > 0 });
}

/**
 * Why a payroll cannot be tied out YET because of its payments, or null when they are no obstacle. Counts the payments that stand (a failed one that was tried again is
 * replaced by the new one), which is the same rule that moves a payroll to Paid; a batch keeps a Failed status after a retry, so batch statuses are not used. Marking a
 * batch paid is what a person says happened, not proof from the bank (that is asked for where the two stages apply). No batches at all is reported by the figures.
 */
export async function tieOutPaymentProblem(orgId: string, runId: string, client: Tx | typeof db = db): Promise<string | null> {
  if (!(await canMarkBatchesPaid(orgId, client))) return null;
  const unpaid = await client.paymentTransaction.count({ where: { organizationId: orgId, batch: { runId }, retries: { none: {} }, status: { not: "PAID" } } });
  if (!unpaid) return null;
  return `${unpaid} payment${unpaid === 1 ? " of this payroll is" : "s of this payroll are"} not marked paid (outstanding, failed, rejected or returned). A payroll is tied out only once every payment is paid.`;
}

/**
 * Records the tie-out and makes the payroll Reconciled, if the three figures are equal to the kobo and every payment is marked paid. Otherwise records the attempt (with
 * the three figures) in the audit log, changes nothing else, and says what stands in the way. The payroll must be posted (locked, or paid).
 */
export async function recordTieOut(ctx: Ctx, runId: string) {
  assertCan(ctx, "payment.manage");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true, status: true, approvedFingerprint: true, prePaymentReconciledAt: true } });
  if (!run) throw new BusinessError(NOT_FOUND);
  // payroll controls P6: where the two stages apply this is stage 2 (after payment): it needs the reconcile right, the stage-1 certificate and proof that every payment was paid
  const stage2 = await twoStageApplies(ctx.orgId, run);
  if (stage2) assertCan(ctx, "payroll.reconcile");
  if (runStatusRank(run.status) > runStatusRank("RECONCILED")) throw new BusinessError("This payroll is archived. Reopen the accounting period it was closed in, with a reason, to change it.");
  if (runStatusRank(run.status) >= runStatusRank("RECONCILED")) throw new BusinessError("This payroll has already been tied out.");
  // not yet tied out (checked above) and posted: that is Locked or Paid, whichever the payment has reached
  if (!isRunFrom(run.status, "LOCKED")) throw new BusinessError("Only a posted payroll (approved and locked) can be tied out.");

  // an open critical finding (suspected fraud, a duplicate payment...) blocks reconciliation, even when the three figures agree
  await assertNoOpenCriticalFindings(ctx.orgId, runId);
  // an open payment hold (a person who may have been paid twice) is looked at before the payroll is signed off
  await assertNoHoldForSignOff(ctx.orgId, runId, "tied out");
  if (stage2 && !run.prePaymentReconciledAt)
    throw new BusinessError("This payroll was never certified as reconciled before payment, so it cannot be reconciled after payment. Someone independent has to certify the figures before payment first.");

  // Separation of duties (the founder's decision of 2026-12-11): whoever released a payment of this payroll cannot certify its reconciliation. Where payroll controls are on. The one
  // exception is the company's only eligible payroll user, who has nobody else to ask: allowed, and recorded as certified by the releaser.
  let releaserCertified = false;
  if (await payrollReviewRequired(ctx.orgId)) {
    const released = await db.paymentBatch.count({ where: { runId, organizationId: ctx.orgId, paidByUserId: ctx.userId } });
    if (released) {
      const staff = await payrollControlStaff(ctx.orgId);
      if (!(staff.length === 1 && staff[0].id === ctx.userId)) throw new BusinessError("You released a payment on this payroll, so someone else has to certify its reconciliation.");
      releaserCertified = true;
    }
  }

  const first = await tieOutFigures(ctx.orgId, runId, db, { evidenced: stage2 });
  // not one of the figures' problems: the certificate BEFORE payment reads those, and could then never be given. Where the two stages apply the bank evidence already asks more.
  // No re-check inside the transaction: a paid payment is final, so what is paid here stays paid.
  const unpaid = stage2 ? null : await tieOutPaymentProblem(ctx.orgId, runId);
  const problems = unpaid ? [...first.problems, unpaid] : first.problems;
  if (problems.length) {
    await logAudit(ctx, {
      action: "PAYROLL_TIEOUT_DIFFERENCE",
      entity: "PayrollRun",
      entityId: runId,
      newValue: { payslipsKobo: first.payslips, ledgerKobo: first.ledger, bankKobo: first.bank, differences: first.result.differences, missing: first.result.missing },
      reason: problems.join(" "),
    });
    throw new BusinessError(`This payroll cannot be tied out. ${problems.join(" ")}`);
  }

  await db.$transaction(async (tx) => {
    // read again inside the transaction, so what is recorded is what was found equal at the moment of recording
    await assertNoOpenCriticalFindings(ctx.orgId, runId, tx);
    await assertNoHoldForSignOff(ctx.orgId, runId, "tied out", tx);
    const f = await tieOutFigures(ctx.orgId, runId, tx, { evidenced: stage2 });
    if (f.problems.length || f.ledger === null || f.bank === null) throw new BusinessError(`The figures changed while the payroll was being tied out. ${f.problems.join(" ")}`.trim());
    const moved = await tx.payrollRun.updateMany({
      where: { id: runId, organizationId: ctx.orgId, status: run.status },
      data: {
        status: "RECONCILED",
        tieOutBy: ctx.name,
        tieOutByUserId: ctx.userId,
        tieOutAt: new Date(),
        tieOutPayslipTotal: koboToString(f.payslips),
        tieOutLedgerTotal: koboToString(f.ledger),
        tieOutBankTotal: koboToString(f.bank),
      },
    });
    if (moved.count !== 1) throw new BusinessError("The payroll changed while it was being tied out. Open it again.");
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "RECONCILED" });
    // a waiver for this payroll has done its job: its follow-up is complete and nothing is left to waive
    await completeWaiverFollowUps(ctx, runId, tx);
    await logAudit(
      ctx,
      { action: "PAYROLL_TIED_OUT", entity: "PayrollRun", entityId: runId, newValue: { payslips: koboToString(f.payslips), ledger: koboToString(f.ledger), bank: koboToString(f.bank), ...(releaserCertified ? { releaserCertified: true } : {}) } },
      tx,
    );
  });
}

/**
 * STAGE 1 of the two-stage reconciliation: certifies that, BEFORE any payment is released, the payslips, the ledger and the payments about to be made agree to the kobo, in total and line
 * by line, and that the bank payment file (if one is made, or where the company pays by file) holds the same people and amount. By someone who did not prepare, submit or approve the payroll.
 * It records who and when on the payroll and writes it to the audit log; the payroll's status does not change. Until it is done no batch can be released (markBatchPaid).
 */
export async function certifyPrePayment(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.reconcile");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId } });
  if (!run) throw new BusinessError(NOT_FOUND);
  if (!(await twoStageApplies(ctx.orgId, run)))
    throw new BusinessError("Reconciliation before payment applies only where payroll controls are on and the payroll was approved under them. This payroll is reconciled in one step, after payment.");
  if (run.prePaymentReconciledAt) throw new BusinessError("This payroll has already been certified as reconciled before payment.");
  if (run.status !== "LOCKED") throw new BusinessError("Only a locked payroll that has not been paid can be certified before payment.");
  const batchCount = await db.paymentBatch.count({ where: { runId, organizationId: ctx.orgId } });
  if (!batchCount) throw new BusinessError("There are no payment batches yet. Make the payment batches first so they can be checked.");
  if (await db.paymentBatch.count({ where: { runId, organizationId: ctx.orgId, paidAt: { not: null } } }))
    throw new BusinessError("A payment batch of this payroll has already been released, so it is too late to certify it before payment.");

  // who: not the person who prepared, submitted or approved it. The one exception is the company's only payroll user, who has nobody else to ask: allowed and recorded.
  let soleUser = false;
  const separation = prePaymentCertifierProblem(ctx.userId, { preparedByUserIds: run.preparedByUserIds, submittedByUserId: run.submittedByUserId, approvedByUserId: run.approvedByUserId });
  if (separation) {
    const staff = await payrollControlStaff(ctx.orgId);
    if (!(staff.length === 1 && staff[0].id === ctx.userId)) throw new BusinessError(separation);
    soleUser = true;
  }

  await assertNoOpenCriticalFindings(ctx.orgId, runId);
  const holds = await openHoldsOf(db, ctx.orgId, runId);
  if (holds.length) throw new BusinessError(`This payroll has ${holds.length} open payment hold${holds.length === 1 ? "" : "s"}. Each has to be looked at and released first.`);
  await assertMatchesApproval(ctx, run, "batches");

  const figures = await tieOutFigures(ctx.orgId, runId);
  const problems = [...figures.problems];
  const records = await db.payrollRecord.findMany({ where: { runId, organizationId: ctx.orgId }, select: { id: true, netPay: true } });
  const standing = await db.paymentTransaction.findMany({ where: { organizationId: ctx.orgId, batch: { runId }, retries: { none: {} } }, select: { recordId: true, amount: true, employee: { select: { employeeNumber: true } } } });
  const payLines = standing.map((t) => ({ recordId: t.recordId, amountKobo: toKobo(t.amount) }));
  problems.push(...lineProblems(records.map((r) => ({ recordId: r.id, netKobo: toKobo(r.netPay) })), payLines));

  // the bank payment file: the latest one made for this payroll must hold the same people and amount (plus those left out of it, who are paid another way). A file is required
  // where this company has already paid another payroll by file.
  const latest = await db.paymentFileExport.findFirst({ where: { runId, organizationId: ctx.orgId }, orderBy: { createdAt: "desc" } });
  const usesFiles = (await db.paymentFileExport.count({ where: { organizationId: ctx.orgId, runId: { not: runId } } })) > 0;
  const paymentsTotal = sumKobo(payLines.map((p) => p.amountKobo));
  let file = null;
  if (latest) {
    const left = new Set((Array.isArray(latest.excluded) ? latest.excluded : []).map((x) => String((x as { employeeNumber?: unknown }).employeeNumber ?? "")));
    const leftOut = standing.filter((t) => left.has(t.employee.employeeNumber));
    file = { rows: latest.rowCount, totalKobo: toKobo(latest.totalAmount), leftOutCount: left.size, leftOutKobo: sumKobo(leftOut.map((t) => toKobo(t.amount))) };
  }
  const fileIssue = fileProblem(file, { count: payLines.length, totalKobo: paymentsTotal }, usesFiles);
  if (fileIssue) problems.push(fileIssue);

  if (problems.length) {
    await logAudit(ctx, {
      action: "PAYROLL_PREPAYMENT_DIFFERENCE",
      entity: "PayrollRun",
      entityId: runId,
      newValue: { payslipsKobo: figures.payslips, ledgerKobo: figures.ledger, paymentsKobo: paymentsTotal, lines: payLines.length },
      reason: problems.join(" "),
    });
    throw new BusinessError(`This payroll cannot be certified before payment. ${problems.join(" ")}`);
  }
  const ledger = figures.ledger;
  if (ledger === null) throw new BusinessError("This payroll has not been posted to the ledger.");

  await db.$transaction(async (tx) => {
    const moved = await tx.payrollRun.updateMany({
      where: { id: runId, organizationId: ctx.orgId, status: "LOCKED", prePaymentReconciledAt: null },
      data: { prePaymentReconciledBy: ctx.name, prePaymentReconciledByUserId: ctx.userId, prePaymentReconciledAt: new Date() },
    });
    if (moved.count !== 1) throw new BusinessError("The payroll changed while it was being certified. Open it again.");
    await logAudit(
      ctx,
      {
        action: "PAYROLL_PREPAYMENT_CERTIFIED",
        entity: "PayrollRun",
        entityId: runId,
        newValue: { payslips: koboToString(figures.payslips), ledger: koboToString(ledger), payments: koboToString(paymentsTotal), lines: payLines.length, file: Boolean(file), ...(soleUser ? { soleUser: true } : {}) },
      },
      tx,
    );
  });
}
