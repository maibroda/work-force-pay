import type { Ctx } from "@/lib/auth/context";
import { canCtx } from "@/lib/hr-functions";
import { ROLE_PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { ROLE_NAMES } from "@/lib/help/generated";
import { pageAllowed } from "@/lib/entitlements/guard";
import { mayDecideOwnRate } from "@/lib/tax-engine";
import { newestFirst, queuesFor, shown, toItem, type InboxEntry, type QueueDef, type QueueKey, type WaitingItem } from "@/lib/waiting";
import { assertCan, db } from "./_base";
import { attendanceApprovalState } from "./attendance-approval";
import { getHrPolicy, todayUtc } from "./hr-policy";
import { hourlyPayEnabled } from "./hourly-pay";
import { holdsMinimumWageApproverGrant } from "./minimum-wage-approver";
import { payrollReviewRequired } from "./payroll-controls";
import { canApproveActivation } from "./policy-register";
import { isDesignatedDecider } from "./probation-workflow";
import { otherHolders } from "./second-person";
import { pendingSickDecisions } from "./sick-leave";

/**
 * WHAT NEEDS YOU (docs/plans/navigation-and-home.md, docs/plans/approval-inbox.md): for the signed-in person, what is waiting on THEM in each queue they may open and decide in. The dashboard card
 * and the bell both read this, so their numbers cannot disagree. READ-ONLY: it counts and lists rows and writes nothing. An entry carries the record's own number or dates and who raised it,
 * never an employee's name, an amount, an identifier or anything a person typed, so no sensitive access is recorded.
 *
 * Every query is limited to the person's own company, and each source applies the same separation rule the queue applies when an item is decided (the function it mirrors is named beside it),
 * so nothing is offered that the person would be refused for. A rule changed in a decision function must be changed here too; tests/integration/approval-inbox.test.ts has a case per queue.
 */

type Entry = Omit<InboxEntry, "queue" | "title" | "area">;
interface Found {
  count: number;
  entries: Entry[];
  overdue?: number;
}
/** `take` 0 counts only (the bell's regular check); above 0 it also lists that many, newest first. */
type Source = (ctx: Ctx, take: number, q: QueueDef) => Promise<Found>;

const NONE: Found = { count: 0, entries: [] };
/** For queues whose rule cannot be written as a database condition: the most that are read. */
export const SCAN = 500;

async function found<T>(count: PromiseLike<number>, take: number, list: (take: number) => PromiseLike<T[]>, entry: (row: T) => Entry): Promise<Found> {
  const n = await count;
  return { count: n, entries: take && n ? (await list(take)).map(entry) : [] };
}

/** "Not raised by me", for a column that may be empty (a plain `not` would also drop the empty ones). */
const notBy = <F extends string>(field: F, me: string) => ({ OR: [{ [field]: null }, { [field]: { not: me } }] }) as { OR: Array<Record<F, null> | Record<F, { not: string }>> };
/** "Not about my own record". */
const notAboutMe = (ctx: Ctx) => (ctx.employeeId ? { employeeId: { not: ctx.employeeId } } : {});

/**
 * "Not entered by me" for the records that keep the maker's account, and the name for older rows (second-person.ts, enteredBy). Own entries are listed only for the sole person who could approve
 * them (own-entry.ts, assertMayApproveEntry), so this asks who else holds the right.
 */
async function notEnteredByMe(ctx: Ctx, permission: Permission | Permission[], userField: string, nameField: string) {
  if ((await otherHolders(ctx, permission)) === 0) return {};
  return { AND: [{ OR: [{ [userField]: { not: ctx.userId } }, { [userField]: null, OR: [{ [nameField]: null }, { [nameField]: { not: ctx.name } }] }] }] };
}
/** The same for a name column that cannot be empty: the database refuses an "is empty" question about it. */
async function notEnteredByMeNamed(ctx: Ctx, permission: Permission | Permission[], userField: string, nameField: string) {
  if ((await otherHolders(ctx, permission)) === 0) return {};
  return { AND: [{ OR: [{ [userField]: { not: ctx.userId } }, { [userField]: null, [nameField]: { not: ctx.name } }] }] };
}

const at = (d: Date | null | undefined) => d?.toISOString() ?? null;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const span = (from: Date, to: Date) => `${ymd(from)} to ${ymd(to)}`;
const item = (id: string, href: string, since: Date | null | undefined, submittedBy: string | null | undefined, reference: string | null = null): Entry => ({
  id,
  href,
  since: at(since),
  submittedBy: submittedBy ?? null,
  reference,
});

const SOURCES: Record<QueueKey, Source> = {
  // attendance-approval.ts (sameRecorder): a day is yours if you recorded it, by user id, or by name for older rows with no id. Many days at once, so it is listed as one entry.
  async ATTENDANCE(ctx, take, q) {
    if (!(await attendanceApprovalState(ctx.orgId)).required) return NONE;
    const waiting = { organizationId: ctx.orgId, approvalStatus: "WAITING" as const };
    const [all, mine] = await Promise.all([
      db.workRegister.count({ where: waiting }),
      db.workRegister.count({ where: { ...waiting, OR: [{ recordedByUserId: ctx.userId }, { recordedByUserId: null, recordedBy: ctx.name }] } }),
    ]);
    const n = all - mine;
    return { count: n, entries: take && n ? [item("attendance", q.href, null, null, `${n} ${n === 1 ? "day" : "days"}`)] : [] };
  },

  // pay-rate-proposals.ts, approvePayRate
  PAY_RATES(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, proposedByUserId: { not: ctx.userId }, ...notAboutMe(ctx) };
    return found(db.payRateProposal.count({ where }), take, (n) => db.payRateProposal.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.proposedBy, `From ${ymd(r.effectiveFrom)}`));
  },

  // change-requests.ts, decide
  DETAIL_CHANGES(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId }, ...notAboutMe(ctx) };
    return found(db.employeeChangeRequest.count({ where }), take, (n) => db.employeeChangeRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, `${r.kind.charAt(0)}${r.kind.slice(1).toLowerCase()} details`));
  },

  // training-evaluation.ts, requesterConflict
  TRAINING(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.trainingRequest.count({ where }), take, (n) => db.trainingRequest.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.requestedBy));
  },

  // no separation rule; the overdue ones (past their legal date) are counted too
  async DATA_REQUESTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "OPEN" as const };
    const [out, overdue] = await Promise.all([
      found(db.dataAccessRequest.count({ where }), take, (n) => db.dataAccessRequest.findMany({ where, orderBy: { receivedOn: "desc" }, take: n }), (r) => item(r.id, q.href, r.receivedOn, r.createdBy, `${r.requestNumber}, due ${ymd(r.dueOn)}`)),
      db.dataAccessRequest.count({ where: { ...where, dueOn: { lt: todayUtc() } } }),
    ]);
    return { ...out, overdue };
  },

  // payroll.ts, approveRun. The sole-operator exception is something a person asks for, not something assigned, so their own payroll is not listed.
  async PAYROLL_RUNS(ctx, take) {
    const me = ctx.userId;
    const reviewedByNone = notBy("reviewedByUserId", me);
    const review = (await payrollReviewRequired(ctx.orgId)) ? reviewedByNone : { OR: [{ selfReviewed: false }, ...reviewedByNone.OR] };
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, NOT: { preparedByUserIds: { has: me } }, AND: [notBy("submittedByUserId", me), review] };
    return found(
      db.payrollRun.count({ where }),
      take,
      (n) => db.payrollRun.findMany({ where, include: { period: { select: { name: true } } }, orderBy: { submittedAt: "desc" }, take: n }),
      (r) => item(r.id, `/payroll/runs/${r.id}`, r.submittedAt ?? r.createdAt, r.submittedBy, `${r.period.name}, run ${r.runNumber}`),
    );
  },

  // reconciliation-waiver.ts, approveWaiver
  RECON_WAIVERS(ctx, take) {
    const me = ctx.userId;
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const, requestedByUserId: { not: me }, run: { NOT: { preparedByUserIds: { has: me } }, AND: [notBy("submittedByUserId", me)] } };
    return found(
      db.reconciliationWaiver.count({ where }),
      take,
      (n) => db.reconciliationWaiver.findMany({ where, include: { run: { select: { runNumber: true, period: { select: { name: true } } } } }, orderBy: { requestedAt: "desc" }, take: n }),
      (r) => item(r.id, `/payroll/runs/${r.runId}`, r.requestedAt, r.requestedBy, `${r.run.period.name}, run ${r.run.runNumber}`),
    );
  },

  // paid-outside-bank.ts, approvePaidOutsideBank: not what you asked for, never your own pay, and not a payroll you prepared or submitted. The reference is something a person typed, so it is not listed.
  PAID_OUTSIDE_BANK(ctx, take, q) {
    const me = ctx.userId;
    const run = { NOT: { preparedByUserIds: { has: me } }, AND: [notBy("submittedByUserId", me)] };
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const, requestedByUserId: { not: me }, transaction: { ...notAboutMe(ctx), batch: { run } } };
    return found(db.paymentOutsideBankRequest.count({ where }), take, (n) => db.paymentOutsideBankRequest.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.requestedBy));
  },

  // inputs.ts, approveOvertime / approveDeduction / approveOtherEarning / approveArrears: not what you entered, unless you are the only person who could approve it
  async OVERTIME(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMeNamed(ctx, "payroll.inputs.approve", "createdByUserId", "createdBy")) };
    return found(db.overtime.count({ where }), take, (n) => db.overtime.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.createdBy, `Worked ${ymd(r.date)}`));
  },
  async DEDUCTIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMeNamed(ctx, "payroll.inputs.approve", "requestedByUserId", "requestedBy")) };
    return found(db.deduction.count({ where }), take, (n) => db.deduction.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy));
  },
  async OTHER_EARNINGS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMe(ctx, "payroll.inputs.approve", "createdByUserId", "createdBy")) };
    return found(db.otherEarning.count({ where }), take, (n) => db.otherEarning.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.createdBy));
  },
  async ARREARS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMeNamed(ctx, "payroll.inputs.approve", "requestedByUserId", "requestedBy")) };
    return found(db.arrears.count({ where }), take, (n) => db.arrears.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy));
  },

  // holiday-adjustments.ts, reviewHolidayAdjustment
  HOLIDAY_ADJUSTMENTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PROPOSED" as const, shiftApprovedByUserId: { not: ctx.userId }, ...notAboutMe(ctx) };
    return found(db.holidayAdjustment.count({ where }), take, (n) => db.holidayAdjustment.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.shiftApprovedBy, `Holiday ${ymd(r.holidayDate)}`));
  },

  // client-inputs.ts, acceptClientInputs
  CLIENT_INPUTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "SUBMITTED" as const, submittedByUserId: { not: ctx.userId } };
    return found(db.clientInputBatch.count({ where }), take, (n) => db.clientInputBatch.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.submittedBy, r.number));
  },

  // settlements.ts, approveSettlement
  SETTLEMENTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, preparedById: { not: ctx.userId } };
    return found(db.exitSettlement.count({ where }), take, (n) => db.exitSettlement.findMany({ where, orderBy: { submittedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.submittedAt ?? r.createdAt, r.preparedBy, r.settlementNumber));
  },

  // loans.ts, approveLoan
  LOANS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, requestedById: { not: ctx.userId } };
    return found(db.staffLoan.count({ where }), take, (n) => db.staffLoan.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.requestedBy, r.loanNumber));
  },

  // hourly-pay.ts, approveHourlyRate and approveCompensationType; pay-basis.ts, approveBasis
  async HOURLY_RATES(ctx, take, q) {
    if (!(await hourlyPayEnabled(ctx.orgId))) return NONE;
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, proposedByUserId: { not: ctx.userId }, ...(ctx.employeeId ? notBy("employeeId", ctx.employeeId) : {}) };
    return found(db.hourlyRate.count({ where }), take, (n) => db.hourlyRate.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.proposedBy, `From ${ymd(r.effectiveFrom)}`));
  },
  PAY_BASIS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, proposedByUserId: { not: ctx.userId } };
    return found(db.contractPayBasis.count({ where }), take, (n) => db.contractPayBasis.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.proposedBy, `From ${ymd(r.effectiveFrom)}`));
  },
  async PAY_METHODS(ctx, take, q) {
    if (!(await hourlyPayEnabled(ctx.orgId))) return NONE;
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, proposedByUserId: { not: ctx.userId }, ...notAboutMe(ctx) };
    return found(db.employeeCompensationType.count({ where }), take, (n) => db.employeeCompensationType.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.proposedBy, `From ${ymd(r.effectiveFrom)}`));
  },

  // billing.ts, approveInvoice
  INVOICES(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "SUBMITTED" as const, AND: [notBy("generatedByUserId", ctx.userId), notBy("submittedByUserId", ctx.userId)] };
    return found(db.clientInvoice.count({ where }), take, (n) => db.clientInvoice.findMany({ where, orderBy: { submittedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.submittedAt ?? r.createdAt, r.submittedBy ?? r.createdBy, r.invoiceNumber));
  },

  // purchase-orders.ts, decidePurchaseOrder
  PURCHASE_ORDERS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, ...notBy("requestedByUserId", ctx.userId) };
    return found(db.purchaseOrder.count({ where }), take, (n) => db.purchaseOrder.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.requestedAt, r.requestedBy, r.orderNumber));
  },

  // matching.ts, approveBillException
  BILL_EXCEPTIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, matchStatus: "EXCEPTION" as const, status: { not: "CANCELLED" as const }, ...notBy("createdByUserId", ctx.userId) };
    return found(db.purchaseInvoice.count({ where }), take, (n) => db.purchaseInvoice.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.createdBy, r.invoiceNumber));
  },

  // receipts.ts, decideRefund
  REFUNDS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.clientRefund.count({ where }), take, (n) => db.clientRefund.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, r.refundNumber));
  },

  // client-notes.ts, decideNote
  CLIENT_NOTES(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.clientNote.count({ where }), take, (n) => db.clientNote.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.requestedBy, r.noteNumber));
  },

  // journals.ts, approveDocument and decideReversal
  JOURNALS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "SUBMITTED" as const, createdByUserId: { not: ctx.userId }, ...notBy("submittedByUserId", ctx.userId) };
    return found(db.journalDocument.count({ where }), take, (n) => db.journalDocument.findMany({ where, orderBy: { submittedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.submittedAt ?? r.createdAt, r.submittedBy ?? r.createdBy, r.documentNumber));
  },
  REVERSALS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.journalReversal.count({ where }), take, (n) => db.journalReversal.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy));
  },

  // tax-engine.ts, decideRate: a proposer may decide their own only where mayDecideOwnRate says so
  TAX_RATES(ctx, take, q) {
    const own = (["VAT", "WHT"] as const).filter((type) => mayDecideOwnRate(ctx.role, type));
    const where = { status: "PENDING" as const, taxCode: { organizationId: ctx.orgId }, OR: [{ requestedByUserId: { not: ctx.userId } }, ...(own.length ? [{ taxCode: { type: { in: own } } }] : [])] };
    return found(db.taxRate.count({ where }), take, (n) => db.taxRate.findMany({ where, include: { taxCode: { select: { code: true } } }, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, `${r.taxCode.code} from ${ymd(r.effectiveFrom)}`));
  },

  // billing-rules.ts, decideRule
  BILLING_RULES(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.billingRule.count({ where }), take, (n) => db.billingRule.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, `From ${ymd(r.effectiveFrom)}`));
  },

  // leave.ts, assertCanDecide and assertMayApproveLeave: never your own; a supervisor only for their own site; not what you entered, unless nobody else could approve it, and a guard with
  // another supervisor has somebody who could
  async LEAVE(ctx, take, q) {
    const notMine = [{ requestedByUserId: { not: ctx.userId } }, { requestedByUserId: null, requestedBy: { not: ctx.name } }];
    const alone = (await otherHolders(ctx, ["leave.approve", "leave.manage"])) === 0;
    const supervisors = alone ? await db.user.findMany({ where: { organizationId: ctx.orgId, active: true, role: "SUPERVISOR", id: { not: ctx.userId } }, select: { id: true } }) : [];
    const unsupervised = { employee: { OR: [{ currentBeatId: null }, { currentBeat: { supervisorId: null } }, { currentBeat: { supervisorId: { notIn: supervisors.map((s) => s.id) } } }] } };
    const offered = !alone ? { AND: [{ OR: notMine }] } : supervisors.length ? { AND: [{ OR: [...notMine, unsupervised] }] } : {};
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...notAboutMe(ctx), ...(ctx.role === "SUPERVISOR" ? { employee: { currentBeat: { supervisorId: ctx.userId } } } : {}), ...offered };
    return found(db.leaveRequest.count({ where }), take, (n) => db.leaveRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, span(r.startDate, r.endDate)));
  },

  // sick-leave.ts keeps every read of the sickness table (a guard test holds that): it applies decideSickSpell's rules and gives no employee and no dates
  async SICK_SPELLS(ctx, take, q) {
    const { count, rows } = await pendingSickDecisions(ctx, take);
    return { count, entries: rows.map((r) => item(r.id, q.href, r.createdAt, r.recordedBy)) };
  },

  // hr.ts, approveExit: not what you started, unless you are the only person who could approve it
  async EXITS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMeNamed(ctx, "hr.approve", "initiatedByUserId", "initiatedBy")) };
    return found(db.exitRecord.count({ where }), take, (n) => db.exitRecord.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.initiatedBy, `Last day ${ymd(r.lastWorkingDate)}`));
  },

  // hr.ts, approveDisciplinary: not your own sanction, unless you are the only person who could approve it
  async DISCIPLINE(ctx, take, q) {
    const commendation = { type: "COMMENDATION" as const };
    const rule = !canCtx(ctx, "discipline.manage")
      ? commendation
      : (await otherHolders(ctx, ["hr.approve", "discipline.manage"])) === 0
        ? {}
        : { OR: [commendation, ...notBy("issuedByUserId", ctx.userId).OR] };
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...rule };
    return found(db.disciplinaryRecord.count({ where }), take, (n) => db.disciplinaryRecord.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.issuedBy));
  },

  // documents.ts, loadForDecision and assertNotOwn; sensitive types need document.sensitive, as in the register
  async DOCUMENTS(ctx, take, q) {
    const rows = await db.employeeDocument.findMany({
      where: {
        organizationId: ctx.orgId,
        typeId: { not: null },
        status: { in: ["SUBMITTED", "UNDER_REVIEW"] },
        ...(canCtx(ctx, "document.sensitive") ? {} : { type: { is: { sensitive: false } } }),
        ...notBy("submittedByUserId", ctx.userId),
      },
      select: { id: true, createdAt: true, submittedAt: true, submittedBy: true, documentNumber: true, versions: { orderBy: { version: "desc" }, take: 1, select: { uploadedByUserId: true } } },
      orderBy: { createdAt: "desc" },
      take: SCAN,
    });
    const mine = rows.filter((r) => r.versions[0]?.uploadedByUserId !== ctx.userId);
    return { count: mine.length, entries: mine.slice(0, take).map((r) => item(r.id, q.href, r.submittedAt ?? r.createdAt, r.submittedBy, r.documentNumber)) };
  },

  // recruitment.ts, approveRequisition and approveOffer
  REQUISITIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, requestedById: { not: ctx.userId } };
    return found(db.jobRequisition.count({ where }), take, (n) => db.jobRequisition.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.requestedBy, r.requisitionNumber));
  },
  OFFERS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING_APPROVAL" as const, createdById: { not: ctx.userId } };
    return found(db.jobOffer.count({ where }), take, (n) => db.jobOffer.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.candidateId}`, r.createdAt, r.createdBy, r.offerNumber));
  },

  // recruitment-panel.ts, decideSelection
  SELECTIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, recommendedById: { not: ctx.userId } };
    return found(db.candidateSelection.count({ where }), take, (n) => db.candidateSelection.findMany({ where, orderBy: { recommendedAt: "desc" }, take: n }), (r) => item(r.candidateId, `${q.href}/${r.candidateId}`, r.recommendedAt, r.recommendedBy));
  },

  // training-cost.ts, decideCost
  TRAINING_COSTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, recordedById: { not: ctx.userId } };
    return found(db.trainingCostLine.count({ where }), take, (n) => db.trainingCostLine.findMany({ where, orderBy: { recordedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.recordedAt, r.recordedBy));
  },

  // career.ts, approvePromotion; recognition.ts, approveAward
  PROMOTIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PROPOSED" as const, proposedByUserId: { not: ctx.userId } };
    return found(db.promotionProposal.count({ where }), take, (n) => db.promotionProposal.findMany({ where, orderBy: { proposedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.proposedAt, r.proposedBy, `From ${ymd(r.intendedOn)}`));
  },
  AWARDS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "NOMINATED" as const, nominatedByUserId: { not: ctx.userId } };
    return found(db.recognitionAward.count({ where }), take, (n) => db.recognitionAward.findMany({ where, orderBy: { nominatedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.nominatedAt, r.nominatedBy));
  },

  // appraisals.ts, approveAppraisal
  APPRAISALS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "SUBMITTED" as const, cycle: { status: { not: "CLOSED" as const } }, ...notBy("reviewerUserId", ctx.userId), ...notAboutMe(ctx) };
    return found(db.appraisal.count({ where }), take, (n) => db.appraisal.findMany({ where, include: { cycle: { select: { name: true } } }, orderBy: { submittedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.submittedAt ?? r.createdAt, null, r.cycle.name));
  },

  // employee-retention.ts, decideErasure
  ERASURES(ctx, take) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.employeeErasure.count({ where }), take, (n) => db.employeeErasure.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `/employees/${r.employeeId}`, r.createdAt, r.requestedBy));
  },

  // personal-records.ts, verifyGuarantor
  async GUARANTORS(ctx, take, q) {
    const separate = (await getHrPolicy(ctx.orgId)).guarantorSeparateVerifier;
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(separate ? { recordedByUserId: { not: ctx.userId } } : {}) };
    return found(db.employeeGuarantor.count({ where }), take, (n) => db.employeeGuarantor.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.recordedBy));
  },

  // lib/pip.ts, approverConflict
  IMPROVEMENT_PLANS(ctx, take, q) {
    const me = ctx.userId;
    const where = {
      organizationId: ctx.orgId,
      ownerUserId: { not: me },
      OR: [
        { status: "AWAITING_APPROVAL" as const, draftedByUserId: { not: me } },
        { status: "OUTCOME_PROPOSED" as const, ...notBy("proposedByUserId", me) },
      ],
    };
    return found(db.performanceImprovementPlan.count({ where }), take, (n) => db.performanceImprovementPlan.findMany({ where, orderBy: { updatedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.proposedAt ?? r.submittedAt ?? r.createdAt, r.proposedBy ?? r.draftedBy));
  },

  // probation-workflow.ts, the HR review of a manager's recommendation
  PROBATION_REVIEWS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "RECOMMENDED" as const, recommendedByUserId: { not: ctx.userId }, ...notAboutMe(ctx) };
    return found(db.probationReview.count({ where }), take, (n) => db.probationReview.findMany({ where, orderBy: { recommendedAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.contractId}`, r.recommendedAt, r.recommendedBy));
  },

  // probation-workflow.ts decisionQueue and probation-reconsideration.ts reconsiderationQueue: named deciders, never anyone who took part
  async PROBATION_DECISIONS(ctx, take, q) {
    const [reviews, again] = await Promise.all([
      db.probationReview.findMany({ where: { organizationId: ctx.orgId, status: "FORWARDED", ...notAboutMe(ctx) }, include: { employee: { select: { departmentId: true } } }, orderBy: [{ recommendedAt: "asc" }, { id: "asc" }], take: SCAN }),
      db.probationReconsideration.findMany({ where: { organizationId: ctx.orgId, status: "FORWARDED", ...notAboutMe(ctx) }, include: { employee: { select: { departmentId: true } } }, orderBy: [{ requestedAt: "asc" }, { id: "asc" }], take: SCAN }),
    ]);
    const waiting = [
      ...reviews.filter((r) => r.recommendedByUserId !== ctx.userId && r.reviewedByUserId !== ctx.userId).map((r) => ({ dept: r.employee.departmentId, entry: item(r.id, `${q.href}/${r.contractId}`, r.reviewedAt ?? r.recommendedAt, r.reviewedBy ?? r.recommendedBy) })),
      ...again.filter((r) => r.requestedByUserId !== ctx.userId && r.hrByUserId !== ctx.userId).map((r) => ({ dept: r.employee.departmentId, entry: item(r.id, `${q.href}/${r.contractId}`, r.hrAt ?? r.requestedAt, r.hrBy ?? r.requestedBy) })),
    ];
    const mine: Entry[] = [];
    const decides = new Map<string | null, boolean>();
    for (const w of waiting) {
      if (!decides.has(w.dept)) decides.set(w.dept, await isDesignatedDecider(ctx, w.dept));
      if (decides.get(w.dept)) mine.push(w.entry);
    }
    return { count: mine.length, entries: mine.slice(0, take) };
  },

  // succession.ts, approveSuccessor: not your own nomination, unless you are the only person who could approve it
  async SUCCESSORS(ctx, take, q) {
    const alone = (await otherHolders(ctx, "succession.manage")) === 0;
    const where = { organizationId: ctx.orgId, status: "PROPOSED" as const, ...(alone ? {} : notBy("proposedByUserId", ctx.userId)) };
    return found(db.successionCandidate.count({ where }), take, (n) => db.successionCandidate.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.createdBy));
  },

  // time-entries.ts, approveTimeEntry and assertMayDecide
  async TIME_ENTRIES(ctx, take, q) {
    const supervisor = ctx.role === "SUPERVISOR";
    if (!canCtx(ctx, supervisor ? "attendance.record" : "payroll.inputs.approve") || !(await hourlyPayEnabled(ctx.orgId))) return NONE;
    const where = {
      organizationId: ctx.orgId,
      status: "SUBMITTED" as const,
      clockOut: { not: null },
      capturedByUserId: { not: ctx.userId },
      ...notBy("completedByUserId", ctx.userId),
      ...notAboutMe(ctx),
      ...(supervisor ? { beat: { supervisorId: ctx.userId } } : {}),
    };
    return found(db.timeEntry.count({ where }), take, (n) => db.timeEntry.findMany({ where, orderBy: { submittedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.submittedAt ?? r.createdAt, r.capturedBy, `Worked ${ymd(r.clockIn)}`));
  },

  // operations.ts, approveMovement: not what you raised, unless you are the only person who could approve it
  async MOVEMENTS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "PENDING" as const, ...(await notEnteredByMeNamed(ctx, "movement.approve", "requestedByUserId", "requestedBy")) };
    return found(db.staffMovement.count({ where }), take, (n) => db.staffMovement.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, r.requestedBy, `From ${ymd(r.effectiveDate)}`));
  },

  // roster-exceptions.ts, decideException
  async ROSTER_EXCEPTIONS(ctx, take, q) {
    const company = await db.organization.findUnique({ where: { id: ctx.orgId }, select: { rosterExceptionsEnabled: true } });
    if (!company?.rosterExceptionsEnabled) return NONE;
    const where = {
      organizationId: ctx.orgId,
      status: "REQUESTED" as const,
      requestedByUserId: { not: ctx.userId },
      ...notAboutMe(ctx),
      ...(ctx.employeeId ? notBy("otherEmployeeId", ctx.employeeId) : {}),
    };
    return found(db.rosterException.count({ where }), take, (n) => db.rosterException.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.requestedBy, `${ymd(r.date)}`));
  },

  // rule-library.ts, verifyRelease: HR and Finance have one place each; no other role can fill either
  async RULE_RELEASES(ctx, take, q) {
    const slot = ctx.role === "HR_ADMIN" ? ("HR" as const) : ctx.role === "FINANCE" ? ("FINANCE" as const) : null;
    if (!slot) return NONE;
    const where = { bureauOrganizationId: ctx.orgId, status: "PROPOSED" as const, proposedByUserId: { not: ctx.userId }, verifications: { none: { slot } } };
    return found(db.ruleRelease.count({ where }), take, (n) => db.ruleRelease.findMany({ where, orderBy: { createdAt: "desc" }, take: n }), (r) => item(r.id, `${q.href}/${r.id}`, r.createdAt, r.proposedBy, r.label));
  },

  // minimum-wage-setting.ts, decideMinimumWageChange
  async MINIMUM_WAGE(ctx, take, q) {
    if (!canCtx(ctx, "minimumwage.setting.approve") && !(await holdsMinimumWageApproverGrant(ctx))) return NONE;
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.minimumWageSettingChange.count({ where }), take, (n) => db.minimumWageSettingChange.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.requestedBy));
  },

  // policy-activation.ts, decideActivation: only the people the founder has named
  async ACTIVATIONS(ctx, take, q) {
    if (!(await canApproveActivation(ctx))) return NONE;
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const, requestedByUserId: { not: ctx.userId } };
    return found(db.policyActivation.count({ where }), take, (n) => db.policyActivation.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.requestedBy));
  },

  // support-access.ts, authoriseSupportAccess
  SUPPORT_ACCESS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const };
    return found(db.supportAccessGrant.count({ where }), take, (n) => db.supportAccessGrant.findMany({ where, orderBy: { requestedAt: "desc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, r.supportName));
  },
};

export async function readQueues(ctx: Ctx, take: number): Promise<Array<{ q: QueueDef; found: Found }>> {
  // a support session is read only and decides nothing
  if (ctx.supportGrant) return [];
  const queues = queuesFor({ can: (p) => canCtx(ctx, p), allowed: (href) => pageAllowed(ctx.entitlements, href) });
  return Promise.all(queues.map(async (q) => ({ q, found: await SOURCES[q.key](ctx, take, q) })));
}

/** The dashboard card: one line per queue that has something in it. */
export async function waitingOnMe(ctx: Ctx): Promise<WaitingItem[]> {
  return shown((await readQueues(ctx, 0)).map(({ q, found: f }) => toItem(q, f.count, f.overdue ?? 0)));
}

/** The bell's number alone. */
export async function waitingTotal(ctx: Ctx): Promise<number> {
  return (await readQueues(ctx, 0)).reduce((sum, r) => sum + r.found.count, 0);
}

/** The bell's list: the total, and up to `take` entries from each queue, newest first, at most `limit` in all. */
export async function inboxFor(ctx: Ctx, take = 20, limit = 100): Promise<{ total: number; entries: InboxEntry[] }> {
  const all = await readQueues(ctx, take);
  const entries = all.flatMap(({ q, found: f }) => f.entries.map((e): InboxEntry => ({ ...e, queue: q.key, title: q.title, area: q.area })));
  return { total: all.reduce((sum, r) => sum + r.found.count, 0), entries: entries.sort(newestFirst).slice(0, limit) };
}

// ───────────────────────────── The administrator's overview (docs/plans/admin-approvals-steps-2-5.md, step 3) ─────────────────────────────

/** Someone who raised nothing and takes part in nothing: with it, the separation rules of the queues leave no item out. */
const OBSERVER = "approval-overview";

/** Queues whose decision belongs to named people or a signing place, which no observer holds: counted from the records themselves. */
const COUNTED_DIRECTLY: Partial<Record<QueueKey, Source>> = {
  async RULE_RELEASES(ctx, take, q) {
    const where = { bureauOrganizationId: ctx.orgId, status: "PROPOSED" as const };
    return found(db.ruleRelease.count({ where }), take, (n) => db.ruleRelease.findMany({ where, select: { id: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: n }), (r) => item(r.id, q.href, r.createdAt, null));
  },
  async PROBATION_DECISIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "FORWARDED" as const };
    const [reviews, again] = await Promise.all([
      db.probationReview.findMany({ where, select: { id: true, recommendedAt: true }, orderBy: [{ recommendedAt: "asc" }, { id: "asc" }], take: SCAN }),
      db.probationReconsideration.findMany({ where, select: { id: true, requestedAt: true }, orderBy: [{ requestedAt: "asc" }, { id: "asc" }], take: SCAN }),
    ]);
    const entries = [...reviews.map((r) => item(r.id, q.href, r.recommendedAt, null)), ...again.map((r) => item(r.id, q.href, r.requestedAt, null))];
    return { count: entries.length, entries: entries.slice(0, take) };
  },
  async ACTIVATIONS(ctx, take, q) {
    const where = { organizationId: ctx.orgId, status: "REQUESTED" as const };
    return found(db.policyActivation.count({ where }), take, (n) => db.policyActivation.findMany({ where, select: { id: true, requestedAt: true }, orderBy: { requestedAt: "asc" }, take: n }), (r) => item(r.id, q.href, r.requestedAt, null));
  },
};

/** The roles that hold the right to decide, in words; a queue decided by named people or a site supervisor has no such right. */
const decidersOf = (q: QueueDef): string =>
  q.decidePerm ? (Object.entries(ROLE_PERMISSIONS) as [keyof typeof ROLE_NAMES, Permission[]][]).filter(([role, perms]) => role !== "SUPER_ADMIN" && perms.includes(q.decidePerm!)).map(([role]) => ROLE_NAMES[role]).join(", ") : "Named people or the site supervisor";

export interface OverviewRow {
  key: QueueKey;
  area: QueueDef["area"];
  title: string;
  href: string;
  count: number;
  overdue: number;
  /** When the longest-waiting item was raised, where the queue records it. */
  oldest: string | null;
  deciders: string;
}

/**
 * Everything waiting in the company, whoever it is waiting for, for the person who manages its users. Numbers and dates only: no name, amount or typed text. It covers the queues on pages
 * the person may already open (it shows nothing new to them) and decides nothing. A support session gets nothing.
 */
export async function approvalOverview(ctx: Ctx): Promise<{ total: number; rows: OverviewRow[]; recent: { action: string; record: string; by: string; at: Date }[] }> {
  assertCan(ctx, "users.manage");
  if (ctx.supportGrant) return { total: 0, rows: [], recent: [] };
  const queues = queuesFor({ can: (p) => canCtx(ctx, p), allowed: (href) => pageAllowed(ctx.entitlements, href) });
  const observer: Ctx = { ...ctx, userId: OBSERVER, name: OBSERVER, employeeId: null, role: "COMPANY_ADMIN" };
  const all = await Promise.all(queues.map(async (q) => ({ q, f: await (COUNTED_DIRECTLY[q.key] ?? SOURCES[q.key])(observer, SCAN, q) })));
  const rows = all
    .filter(({ f }) => f.count > 0)
    .map(({ q, f }): OverviewRow => ({ key: q.key, area: q.area, title: q.title, href: q.href, count: f.count, overdue: f.overdue ?? 0, oldest: f.entries.reduce<string | null>((min, e) => (e.since && (!min || e.since < min) ? e.since : min), null), deciders: decidersOf(q) }));
  const recent = canCtx(ctx, "audit.view")
    ? await db.auditLog.findMany({ where: { organizationId: ctx.orgId, OR: [{ action: { contains: "APPROVE" } }, { action: { contains: "REJECT" } }] }, select: { action: true, entity: true, userName: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 25 })
    : [];
  return { total: rows.reduce((sum, r) => sum + r.count, 0), rows, recent: recent.map((r) => ({ action: r.action, record: r.entity, by: r.userName, at: r.createdAt })) };
}
