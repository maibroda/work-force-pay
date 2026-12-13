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
 */
import type { Ctx } from "@/lib/auth/context";
import { koboToString, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import { derivePaymentState, type PaymentState } from "@/lib/payroll/payment-state";
import { compareTieOut, type TieOutResult } from "@/lib/payroll/tie-out";
import { isRunFrom, runStatusRank } from "@/lib/run-status";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { recordRunStatus } from "./run-status";
import { assertNoOpenCriticalFindings } from "./reconciliation-findings";
import { completeWaiverFollowUps } from "./reconciliation-follow-up";
import { payrollReviewRequired } from "./payroll-controls";
import { payrollControlStaff } from "./payroll-staff";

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
export async function tieOutFigures(orgId: string, runId: string, client: Tx | typeof db = db): Promise<TieOutFigureSet> {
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
    select: { totalAmount: true, transactions: { select: { amount: true, retries: { select: { id: true }, take: 1 } } } },
  });
  let bank: Kobo | null = null;
  if (!batches.length) problems.push("No payment batches have been made for this payroll yet, so there is no bank figure to compare.");
  else {
    // a failed payment that was tried again is replaced by the new one: only the payments that stand count, so the retry is not counted twice
    const standing = batches.flatMap((b) => b.transactions.filter((t) => t.retries.length === 0));
    const replaced = batches.flatMap((b) => b.transactions.filter((t) => t.retries.length > 0));
    bank = sumKobo(standing.map((t) => toKobo(t.amount)));
    const headers = (sumKobo(batches.map((b) => toKobo(b.totalAmount))) - sumKobo(replaced.map((t) => toKobo(t.amount)))) as Kobo;
    if (headers !== bank) {
      const damaged = `The payment batch totals (${naira(headers)}) do not equal the payments inside them (${naira(bank)}).`;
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
    client.paymentBatch.findMany({ where: { runId, organizationId: orgId }, select: { status: true, transactions: { select: { retries: { select: { id: true }, take: 1 } } } } }),
    client.paymentFileExport.count({ where: { runId, organizationId: orgId } }),
  ]);
  // a batch whose every payment was replaced by a retry no longer stands: the retry's batch speaks for it
  const standing = batches.filter((b) => b.transactions.some((t) => t.retries.length === 0));
  return derivePaymentState({ batches: standing, fileExported: files > 0 });
}

/**
 * Records the tie-out and makes the payroll Reconciled, if the three figures are equal to the kobo. Otherwise records the attempt (with the three figures) in the audit
 * log, changes nothing else, and says what differs. A posted payroll (locked, or paid) can be tied out whether or not it has been paid: its payment state is separate.
 */
export async function recordTieOut(ctx: Ctx, runId: string) {
  assertCan(ctx, "payment.manage");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true, status: true } });
  if (!run) throw new BusinessError(NOT_FOUND);
  if (runStatusRank(run.status) > runStatusRank("RECONCILED")) throw new BusinessError("This payroll is archived. Reopen the accounting period it was closed in, with a reason, to change it.");
  if (runStatusRank(run.status) >= runStatusRank("RECONCILED")) throw new BusinessError("This payroll has already been tied out.");
  // not yet tied out (checked above) and posted: that is Locked or Paid, whichever the payment has reached
  if (!isRunFrom(run.status, "LOCKED")) throw new BusinessError("Only a posted payroll (approved and locked) can be tied out.");

  // an open critical finding (suspected fraud, a duplicate payment...) blocks reconciliation, even when the three figures agree
  await assertNoOpenCriticalFindings(ctx.orgId, runId);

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

  const first = await tieOutFigures(ctx.orgId, runId);
  if (first.problems.length) {
    await logAudit(ctx, {
      action: "PAYROLL_TIEOUT_DIFFERENCE",
      entity: "PayrollRun",
      entityId: runId,
      newValue: { payslipsKobo: first.payslips, ledgerKobo: first.ledger, bankKobo: first.bank, differences: first.result.differences, missing: first.result.missing },
      reason: first.problems.join(" "),
    });
    throw new BusinessError(`This payroll cannot be tied out. ${first.problems.join(" ")}`);
  }

  await db.$transaction(async (tx) => {
    // read again inside the transaction, so what is recorded is what was found equal at the moment of recording
    await assertNoOpenCriticalFindings(ctx.orgId, runId, tx);
    const f = await tieOutFigures(ctx.orgId, runId, tx);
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
