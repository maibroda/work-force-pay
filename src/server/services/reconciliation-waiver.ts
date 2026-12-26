/**
 * The reconciliation waiver (payroll governance step 4a, docs/plans/payroll-governance-plan.md).
 *
 * A posted payroll becomes Reconciled only when the payslips, the ledger and the bank payments are equal to the kobo (payroll-tie-out.ts, the ONLY code that may do it). When they cannot
 * agree yet (a payment in transit, a returned payment, a bank charge) the company may ask for a WAIVER. A waiver is a controlled exception and an INDICATOR beside the payroll's status:
 *
 *  - it never makes the payroll Reconciled, and the real tie-out result at the time of the request is kept as it was;
 *  - it is asked for with a reason and the outstanding items, and decided by a DIFFERENT person who did not prepare or submit the payroll (the database checks the first part too);
 *  - the difference between the figures is judged as a whole (related differences are added together): a material one (the greater of N10,000 or 0.1% of net pay) must have been
 *    investigated and explained, an unexplained material part is refused;
 *  - a critical finding (suspected fraud, a duplicate payment...) blocks it until resolved;
 *  - approval creates a follow-up to bring the payroll to a real reconciliation; it is tracked as open or overdue (shown, not enforced).
 */
import type { Ctx } from "@/lib/auth/context";
import { koboToString, MoneyError, sumKobo, toKobo, type Kobo } from "@/lib/money-exact";
import {
  followUpDueDate,
  followUpState,
  materialityThreshold,
  tieOutGap,
  waiverProblems,
  type FollowUpState,
} from "@/lib/payroll/reconciliation-waiver";
import { isRunFrom, runStatusRank } from "@/lib/run-status";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { openCriticalFindings, assertNoOpenCriticalFindings } from "./reconciliation-findings";
import { assertNoHoldForSignOff } from "./payment-integrity";
import { tieOutFigures, tieOutPaymentProblem } from "./payroll-tie-out";

const NOT_FOUND = "Payroll run not found.";
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** The real figures of the payroll now, the gap between them, the materiality threshold, and what is missing. Nothing is stored. */
export async function waiverFigures(orgId: string, runId: string, client: Tx | typeof db = db) {
  const f = await tieOutFigures(orgId, runId, client);
  return { ...f, gap: tieOutGap(f), threshold: materialityThreshold(f.payslips), missing: f.result.missing };
}

/** The waiver now in force for the payroll (asked for and waiting, or approved), with its items. */
export async function liveWaiverForRun(orgId: string, runId: string) {
  return db.reconciliationWaiver.findFirst({ where: { organizationId: orgId, runId, live: true }, include: { items: { orderBy: { id: "asc" } } } });
}

/** Every waiver ever asked for on the payroll, newest first. */
export async function waiverHistory(orgId: string, runId: string) {
  return db.reconciliationWaiver.findMany({ where: { organizationId: orgId, runId }, include: { items: { orderBy: { id: "asc" } } }, orderBy: { requestedAt: "desc" } });
}

/** The figures agree, so there is no difference to waive: say what to do instead (a tie-out waits until the payroll is paid). */
async function nothingToWaive(orgId: string, runId: string): Promise<BusinessError> {
  const unpaid = await tieOutPaymentProblem(orgId, runId);
  if (unpaid) return new BusinessError(`The figures agree, so there is nothing to waive. This payroll can be tied out once it is paid: ${unpaid}`);
  return new BusinessError("This payroll can be tied out now: record the tie-out instead of a waiver.");
}

export type WaiverItemForm = { category: string; amount: string; note?: string };
export type WaiverRequestForm = { reason: string; investigation?: string; items: WaiverItemForm[] };

function parseItems(items: WaiverItemForm[]) {
  try {
    return items.map((i) => ({ category: i.category, amountKobo: toKobo(i.amount), note: (i.note ?? "").trim() }));
  } catch (e) {
    if (e instanceof MoneyError) throw new BusinessError(e.message);
    throw e;
  }
}

/** Asks for a waiver of this posted payroll's tie-out. */
export async function requestWaiver(ctx: Ctx, runId: string, form: WaiverRequestForm) {
  assertCan(ctx, "reconciliation.waiver");
  const run = await db.payrollRun.findFirst({ where: { id: runId, organizationId: ctx.orgId }, select: { id: true, status: true } });
  if (!run) throw new BusinessError(NOT_FOUND);
  if (runStatusRank(run.status) >= runStatusRank("RECONCILED")) throw new BusinessError("This payroll has already been tied out, so there is nothing to waive.");
  if (!isRunFrom(run.status, "LOCKED")) throw new BusinessError("Only a posted payroll (approved and locked) can be waived.");
  if (await db.reconciliationWaiver.findFirst({ where: { runId, live: true }, select: { id: true } })) throw new BusinessError("This payroll already has a waiver, asked for or approved.");

  const figures = await waiverFigures(ctx.orgId, runId);
  if (figures.structural.length) throw new BusinessError(`${figures.structural.join(" ")} That is damaged data to correct, not a difference to waive.`);
  if (!figures.problems.length) throw await nothingToWaive(ctx.orgId, runId);

  const items = parseItems(form.items);
  const open = await openCriticalFindings(ctx.orgId, runId);
  const problems = waiverProblems({ reason: form.reason, investigation: form.investigation ?? "", items, gap: figures.gap, threshold: figures.threshold, missingFigures: figures.missing, openCriticalFindings: open.length });
  if (problems.length) throw new BusinessError(problems.join(" "));

  const explained = sumKobo(items.map((i) => i.amountKobo));
  const unexplained = (figures.gap - explained) as Kobo;
  const waiver = await db.$transaction(async (tx) => {
    const w = await tx.reconciliationWaiver.create({
      data: {
        organizationId: ctx.orgId,
        runId,
        status: "REQUESTED",
        live: true,
        requestedBy: ctx.name,
        requestedByUserId: ctx.userId,
        reason: form.reason.trim(),
        investigation: (form.investigation ?? "").trim() || null,
        payslipTotal: koboToString(figures.payslips),
        ledgerTotal: figures.ledger === null ? null : koboToString(figures.ledger),
        bankTotal: figures.bank === null ? null : koboToString(figures.bank),
        differenceTotal: koboToString(figures.gap),
        missingFigures: figures.missing,
        materialityThreshold: koboToString(figures.threshold),
        unexplained: koboToString(unexplained),
        items: { create: items.map((i) => ({ category: i.category, amount: koboToString(i.amountKobo), note: i.note || null })) },
      },
    });
    await logAudit(
      ctx,
      {
        action: "RECONCILIATION_WAIVER_REQUESTED",
        entity: "PayrollRun",
        entityId: runId,
        newValue: { waiverId: w.id, differenceKobo: figures.gap, thresholdKobo: figures.threshold, unexplainedKobo: unexplained, missing: figures.missing, items: items.map((i) => ({ category: i.category, kobo: i.amountKobo })) },
        reason: form.reason.trim(),
      },
      tx,
    );
    return w;
  });
  return waiver;
}

async function waiverFor(ctx: Ctx, waiverId: string) {
  const w = await db.reconciliationWaiver.findFirst({
    where: { id: waiverId, organizationId: ctx.orgId },
    include: { run: { select: { id: true, status: true, preparedByUserIds: true, submittedByUserId: true } } },
  });
  if (!w) throw new BusinessError("Reconciliation waiver not found.");
  return w;
}

function mustBeWaiting(w: { status: string }) {
  if (w.status !== "REQUESTED") throw new BusinessError(`This waiver is not waiting for a decision: it is already ${w.status.toLowerCase()}.`);
}

/** Approves the waiver. A different person from whoever asked, and not someone who prepared or submitted the payroll. The payroll's status does not change. */
export async function approveWaiver(ctx: Ctx, waiverId: string, note: string) {
  assertCan(ctx, "reconciliation.waiver");
  const w = await waiverFor(ctx, waiverId);
  mustBeWaiting(w);
  if (w.requestedByUserId === ctx.userId) throw new BusinessError("You asked for it, so someone else has to approve or reject it.");
  if (w.run.preparedByUserIds.includes(ctx.userId) || w.run.submittedByUserId === ctx.userId) throw new BusinessError("You prepared or submitted this payroll, so someone else has to decide on its waiver.");
  await assertNoOpenCriticalFindings(ctx.orgId, w.runId);
  await assertNoHoldForSignOff(ctx.orgId, w.runId, "waived");
  if (runStatusRank(w.run.status) >= runStatusRank("RECONCILED")) throw new BusinessError("This payroll has already been tied out, so there is nothing to waive.");

  // the real figures now must still be the ones the waiver was asked for against
  const now = await waiverFigures(ctx.orgId, w.runId);
  const same =
    koboToString(now.payslips) === w.payslipTotal.toFixed(2) &&
    (now.ledger === null ? null : koboToString(now.ledger)) === (w.ledgerTotal === null ? null : w.ledgerTotal.toFixed(2)) &&
    (now.bank === null ? null : koboToString(now.bank)) === (w.bankTotal === null ? null : w.bankTotal.toFixed(2));
  if (!same) throw new BusinessError("The figures have changed since the waiver was asked for: it has to be asked for again.");
  if (!now.problems.length) throw await nothingToWaive(ctx.orgId, w.runId);

  const decidedAt = new Date();
  await db.$transaction(async (tx) => {
    const done = await tx.reconciliationWaiver.updateMany({
      where: { id: w.id, organizationId: ctx.orgId, status: "REQUESTED" },
      data: { status: "APPROVED", decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt, decisionNote: note.trim() || null, followUpDueOn: followUpDueDate(isoDay(decidedAt)), followUpStatus: "OPEN" },
    });
    if (done.count !== 1) throw new BusinessError("This waiver was decided while you were looking at it.");
    await logAudit(ctx, { action: "RECONCILIATION_WAIVER_APPROVED", entity: "PayrollRun", entityId: w.runId, newValue: { waiverId: w.id, requestedByUserId: w.requestedByUserId }, reason: note.trim() || undefined }, tx);
  });
}

/** Rejects the waiver, with a reason. A different person from whoever asked. */
export async function rejectWaiver(ctx: Ctx, waiverId: string, reason: string) {
  assertCan(ctx, "reconciliation.waiver");
  const w = await waiverFor(ctx, waiverId);
  mustBeWaiting(w);
  if (w.requestedByUserId === ctx.userId) throw new BusinessError("You asked for it, so someone else has to approve or reject it.");
  const why = reason.trim();
  if (!why) throw new BusinessError("Give the reason for rejecting the waiver.");
  await db.$transaction(async (tx) => {
    const done = await tx.reconciliationWaiver.updateMany({
      where: { id: w.id, organizationId: ctx.orgId, status: "REQUESTED" },
      data: { status: "REJECTED", live: null, decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: why },
    });
    if (done.count !== 1) throw new BusinessError("This waiver was decided while you were looking at it.");
    await logAudit(ctx, { action: "RECONCILIATION_WAIVER_REJECTED", entity: "PayrollRun", entityId: w.runId, newValue: { waiverId: w.id }, reason: why }, tx);
  });
}

/** The person who asked takes the request back, before it is decided. */
export async function withdrawWaiver(ctx: Ctx, waiverId: string) {
  assertCan(ctx, "reconciliation.waiver");
  const w = await waiverFor(ctx, waiverId);
  mustBeWaiting(w);
  if (w.requestedByUserId !== ctx.userId) throw new BusinessError("Only the person who asked for it can withdraw it.");
  await db.$transaction(async (tx) => {
    const done = await tx.reconciliationWaiver.updateMany({
      where: { id: w.id, organizationId: ctx.orgId, status: "REQUESTED" },
      data: { status: "WITHDRAWN", live: null, decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: "Withdrawn by the person who asked for it." },
    });
    if (done.count !== 1) throw new BusinessError("This waiver was decided while you were looking at it.");
    await logAudit(ctx, { action: "RECONCILIATION_WAIVER_WITHDRAWN", entity: "PayrollRun", entityId: w.runId, newValue: { waiverId: w.id } }, tx);
  });
}

export type WaiverFollowUpItem = {
  id: string;
  runId: string;
  runNumber: number;
  periodName: string;
  requestedBy: string;
  decidedBy: string | null;
  dueOn: string;
  state: FollowUpState;
  differenceKobo: Kobo;
};

/** Every approved waiver whose payroll is still to be tied out for real, and whether its follow-up is open or overdue. This company only. */
export async function waiverFollowUpTracking(orgId: string, now: Date = new Date()) {
  const rows = await db.reconciliationWaiver.findMany({
    where: { organizationId: orgId, status: "APPROVED", followUpStatus: "OPEN" },
    include: { run: { select: { runNumber: true, period: { select: { name: true } } } } },
    orderBy: { followUpDueOn: "asc" },
  });
  const today = isoDay(now);
  const items: WaiverFollowUpItem[] = rows.map((r) => ({
    id: r.id,
    runId: r.runId,
    runNumber: r.run.runNumber,
    periodName: r.run.period.name,
    requestedBy: r.requestedBy,
    decidedBy: r.decidedBy,
    dueOn: r.followUpDueOn ?? "",
    state: followUpState(r.followUpDueOn ?? "", today),
    differenceKobo: toKobo(r.differenceTotal),
  }));
  return { items, open: items.length, overdue: items.filter((i) => i.state === "OVERDUE").length };
}
