import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { approveRun, lockRun, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid, reconcileBatch } from "@/server/services/payments";
import { listRunStatusEvents } from "@/server/services/run-status";
import { certifyPrePayment, recordTieOut } from "@/server/services/payroll-tie-out";
import { periodFor, transitionPeriod } from "@/server/services/periods";
import { assertReadyToClose, evaluateClose, waiveCheck } from "@/server/services/period-close";
import { approveWaiver, liveWaiverForRun, requestWaiver } from "@/server/services/reconciliation-waiver";
import { raiseFinding, resolveFinding } from "@/server/services/reconciliation-findings";
import { recordPaymentOutcome, retryPayment } from "@/server/services/payment-integrity";
import { isolatedOrg } from "../helpers";

/**
 * Payroll governance step 4b (docs/plans/payroll-governance-plan.md): the period-close check "payroll runs reconciled or waived", and the archiving of payrolls that follows
 * the authorised close of an accounting period. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** The bank statement for every batch of a payroll, with the bank's own reference for each payment: the proof that the money was paid, which the second stage of reconciliation needs (payroll controls P6). */
async function loadStatements(by: Parameters<typeof reconcileBatch>[0], runId: string) {
  for (const b of await db.paymentBatch.findMany({ where: { runId } })) {
    const list = await db.paymentTransaction.findMany({ where: { batchId: b.id } });
    await reconcileBatch(by, b.id, ["account_number,amount,reference,status", ...list.map((x, n) => `${x.accountNumber},${x.amount.toFixed(2)},STMT-${b.id.slice(-4)}-${n},PAID`)].join("\n"));
  }
}

/** Two people, two banks, locked and posted to the ledger; July 2026. Optionally paid and tied out. */
async function world(opts: { paid?: boolean; tiedOut?: boolean; controlsOn?: boolean; banks?: string[] } = {}) {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const releaser = t.ctx("FINANCE", null, 3);
  const tier = t.ctx("FINANCE", null, 4);
  const requester = t.ctx("FINANCE", null, 5);
  const waiverApprover = t.ctx("COMPANY_ADMIN", null, 6);
  const softCloser = t.ctx("COMPANY_ADMIN", null, 7); // holds the approve permission too, so the rule that someone else must close is what stops them
  const closer = t.ctx("COMPANY_ADMIN", null, 8);
  const reopener = t.ctx("COMPANY_ADMIN", null, 9);
  const payPeriod = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: payPeriod.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test" } });
  const banks = opts.banks ?? ["GTBank", "Access Bank"];
  const nets = [100000.55, 99999.45];
  for (let i = 0; i < 2; i++) {
    const e = await createEmployee(hr, { firstName: "Staff", lastName: `No${i + 1}`, employmentDate: "2025-01-01", categoryId: t.guardId });
    await db.payrollRecord.create({
      data: {
        organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `Staff No${i + 1}`, categoryName: "Security Guard",
        bankName: banks[i], accountNumber: `01234567${i}9`, accountName: `STAFF NO${i + 1}`,
        basisDays: 30, daysWorked: 30, monthlyGross: nets[i], earnedGross: nets[i], totalEarnings: nets[i], pensionBase: 0, employeePension: 0, employerPension: 0,
        taxableIncome: nets[i], paye: 0, totalDeductions: 0, netPay: nets[i], employerCost: 120000, taxRuleVersion: "test", lines: [{ type: "EARNING", code: "BASIC", name: "Basic", amount: nets[i] }], locations: [],
      },
    });
  }
  await submitForApproval(prep, run.id);
  await approveRun(approver, run.id);
  await lockRun(locker, run.id);
  // the payroll controls are switched on once the payroll is posted, so the review step does not get in the way of building it
  if (opts.controlsOn) await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const batches = await createPaymentBatches(releaser, run.id);
  // with payroll controls on, nothing is released until someone independent certifies the payroll before payment, and it is reconciled after payment only on proof (payroll controls P6)
  if (opts.controlsOn && (opts.paid || opts.tiedOut)) await certifyPrePayment(tier, run.id);
  if (opts.paid) for (const b of batches) await markBatchPaid(releaser, b.id);
  if (opts.tiedOut && opts.controlsOn) await loadStatements(tier, run.id);
  // a payroll Reconciled but unpaid can only be one tied out before 2026-12-24 (a tie-out now waits for payment), so that old data is built directly
  if (opts.tiedOut && !opts.paid) await db.payrollRun.update({ where: { id: run.id }, data: { status: "RECONCILED", tieOutBy: tier.name, tieOutByUserId: tier.userId, tieOutAt: new Date() } });
  else if (opts.tiedOut) await recordTieOut(tier, run.id);
  const accounting = await periodFor(db, t.org.id, day("2026-07-31"));
  const read = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const softClose = () => transitionPeriod(softCloser, accounting.id, "SOFT_CLOSE");
  const close = () => transitionPeriod(closer, accounting.id, "CLOSE");
  const reopen = (reason = "A correction is needed to the July journals.") => transitionPeriod(reopener, accounting.id, "REOPEN", reason);
  /** Makes the bank one kobo out, so the payroll cannot be tied out, and asks for a waiver that a second person approves. */
  const waive = async () => {
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: 0.01 } } });
    await db.paymentBatch.update({ where: { id: batches[0].id }, data: { totalAmount: { increment: 0.01 } } });
    await requestWaiver(requester, run.id, { reason: "One kobo difference from the bank file; matched next week.", investigation: "", items: [{ category: "TIMING_DIFFERENCE", amount: "0.01", note: "Rounding at the bank" }] });
    const live = await liveWaiverForRun(t.org.id, run.id);
    await approveWaiver(waiverApprover, live!.id, "Agreed.");
  };
  return { t, run, batches, accounting, read, softClose, close, reopen, waive, tier, requester, waiverApprover, softCloser, closer, reopener, releaser, locker };
}

describe("closing a period archives the payrolls that qualify", () => {
  it("archives a reconciled, paid payroll, recording who closed the period, when, and which period", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    expect((await w.read()).status).toBe("RECONCILED"); // soft closing archives nothing
    await w.close();
    const run = await w.read();
    expect(run.status).toBe("ARCHIVED");
    expect([run.archivedByUserId, run.archivedBy, run.archivedPeriodId]).toEqual([w.closer.userId, w.closer.name, w.accounting.id]);
    expect(run.archivedAt).toBeInstanceOf(Date);
    const events = await listRunStatusEvents(w.locker, w.run.id);
    expect(events.at(-1)).toMatchObject({ fromStatus: "RECONCILED", toStatus: "ARCHIVED", byUserId: w.closer.userId });
    expect(events.at(-1)!.reason).toMatch(/Jul 2026.*closed/i);
    const audit = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_ARCHIVED" } });
    expect(audit).not.toBeNull();
    const periodAudit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.accounting.id, action: "PERIOD_CLOSE" } });
    expect(JSON.stringify(periodAudit.newValue)).toContain('"payrollsArchived":1');
  }, 180_000);

  it("never archives by the soft close, nor by the person who soft closed the period closing it", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    await expect(transitionPeriod(w.softCloser, w.accounting.id, "CLOSE")).rejects.toThrow(/someone else has to close/i);
    expect((await w.read()).status).toBe("RECONCILED");
    // and a person without the approve permission cannot close it at all
    await expect(transitionPeriod(w.t.ctx("AUDITOR", null, 20), w.accounting.id, "CLOSE")).rejects.toThrow();
    expect((await w.read()).status).toBe("RECONCILED");
  }, 180_000);

  it("archives a paid payroll that is waived, although a waiver never made it Reconciled", async () => {
    const w = await world({ paid: true, controlsOn: true });
    await w.waive();
    expect((await w.read()).status).toBe("PAID");
    await w.softClose();
    await w.close();
    const run = await w.read();
    expect(run.status).toBe("ARCHIVED");
    expect(run.tieOutAt).toBeNull(); // still never tied out
    expect((await listRunStatusEvents(w.locker, w.run.id)).at(-1)).toMatchObject({ fromStatus: "PAID", toStatus: "ARCHIVED" });
  }, 180_000);

  it("leaves a reconciled payroll whose payment is not complete, closes the period anyway, and says why in the audit", async () => {
    const w = await world({ tiedOut: true }); // reconciled, but no batch paid
    await w.softClose();
    await w.close();
    expect((await w.read()).status).toBe("RECONCILED");
    const periodAudit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.accounting.id, action: "PERIOD_CLOSE" } });
    expect(JSON.stringify(periodAudit.newValue)).toMatch(/payment is not complete.*not yet paid/i);
    expect((await db.accountingPeriod.findUniqueOrThrow({ where: { id: w.accounting.id } })).status).toBe("CLOSED");
  }, 180_000);

  // docs/plans/payment-state-after-retry.md
  it("archives a reconciled payroll whose failed payment was tried again and paid", async () => {
    const w = await world({ banks: ["GTBank", "GTBank"] }); // one batch of two, so the old batch keeps a payment that still stands
    const [first] = await db.paymentTransaction.findMany({ where: { batchId: w.batches[0].id }, orderBy: { amount: "desc" } });
    await recordPaymentOutcome(w.tier, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, w.batches[0].id);
    const retry = await retryPayment(w.tier, first.id);
    await markBatchPaid(w.releaser, retry.batchId);
    await recordTieOut(w.tier, w.run.id);
    await w.softClose();
    await w.close();
    const closed = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.accounting.id, action: "PERIOD_CLOSE" } });
    expect(JSON.stringify(closed.newValue)).not.toMatch(/payment is not complete/i);
    expect((await w.read()).status).toBe("ARCHIVED");
  }, 180_000);

  it("closes the period and archives when the retried payment was alone in its batch", async () => {
    const w = await world(); // two banks, so each payment is alone in its batch
    const first = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: w.batches[0].id } });
    await recordPaymentOutcome(w.tier, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, w.batches[1].id);
    const retry = await retryPayment(w.tier, first.id);
    await markBatchPaid(w.releaser, retry.batchId);
    await recordTieOut(w.tier, w.run.id);
    await w.softClose();
    await w.close();
    expect((await w.read()).status).toBe("ARCHIVED");
  }, 180_000);

  it("does not touch another company's payroll", async () => {
    const mine = await world({ paid: true, tiedOut: true });
    const other = await world({ paid: true, tiedOut: true });
    await mine.softClose();
    await mine.close();
    expect((await mine.read()).status).toBe("ARCHIVED");
    expect((await other.read()).status).toBe("RECONCILED");
  }, 240_000);
});

describe("the period-close check: payroll runs reconciled or waived", () => {
  it("stops the close of a company with the payroll controls on while a posted payroll is neither, and the close waiver cannot reach it", async () => {
    const w = await world({ paid: true, controlsOn: true });
    const { checks } = await evaluateClose(w.closer, w.accounting);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ kind: "HARD", status: "FAIL", count: 1 });
    await w.softClose();
    await expect(assertReadyToClose(w.closer, w.accounting)).rejects.toThrow(/neither reconciled nor covered by an approved waiver/i);
    await expect(w.close()).rejects.toThrow(/can't be closed yet/i);
    await expect(waiveCheck(w.closer, w.accounting.id, "PAYROLL_RECONCILED", "We will tie it out later, honestly.")).rejects.toThrow(/can't be waived|cannot be waived/i);
    expect((await db.accountingPeriod.findUniqueOrThrow({ where: { id: w.accounting.id } })).status).toBe("SOFT_CLOSED");
    expect((await w.read()).status).toBe("PAID");
  }, 180_000);

  it("lets it close once the payroll is tied out, or its waiver is approved by a second person", async () => {
    const tied = await world({ paid: true, controlsOn: true });
    await loadStatements(tied.tier, tied.run.id);
    await recordTieOut(tied.tier, tied.run.id);
    await tied.softClose();
    await tied.close();
    expect((await tied.read()).status).toBe("ARCHIVED");

    const waived = await world({ paid: true, controlsOn: true });
    await waived.waive();
    await waived.softClose();
    await waived.close();
    expect((await waived.read()).status).toBe("ARCHIVED");
  }, 240_000);

  it("a waiver that is only asked for, not yet approved, does not count", async () => {
    const w = await world({ paid: true, controlsOn: true });
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: w.batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: 0.01 } } });
    await db.paymentBatch.update({ where: { id: w.batches[0].id }, data: { totalAmount: { increment: 0.01 } } });
    await requestWaiver(w.requester, w.run.id, { reason: "One kobo difference from the bank file.", investigation: "", items: [{ category: "TIMING_DIFFERENCE", amount: "0.01", note: "Rounding" }] });
    await w.softClose();
    await expect(w.close()).rejects.toThrow(/neither reconciled nor covered/i);
  }, 180_000);

  it("only informs a company with the controls off: the period closes and the payroll is left as it was", async () => {
    const w = await world({ paid: true });
    const { checks } = await evaluateClose(w.closer, w.accounting);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ kind: "ADVISORY", status: "WARN", count: 1 });
    await w.softClose();
    await w.close();
    expect((await w.read()).status).toBe("PAID");
    expect((await db.accountingPeriod.findUniqueOrThrow({ where: { id: w.accounting.id } })).status).toBe("CLOSED");
  }, 180_000);

  it("passes, saying so, when nothing is outstanding", async () => {
    const w = await world({ paid: true, tiedOut: true, controlsOn: true });
    const { checks } = await evaluateClose(w.closer, w.accounting);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ status: "PASS", count: 0 });
    expect(checks.find((c) => c.code === "PAYROLL_CRITICAL_FINDINGS")).toBeUndefined(); // shown only while a finding is open
  }, 180_000);
});

describe("an open critical finding", () => {
  it("stops the close for any company, even a reconciled and paid payroll, until a different person resolves it; then it archives", async () => {
    const w = await world({ paid: true, tiedOut: true }); // controls OFF
    await raiseFinding(w.requester, w.run.id, "DUPLICATE_PAYMENT", "One person appears to have been paid twice.", null);
    const finding = await db.reconciliationFinding.findFirstOrThrow({ where: { runId: w.run.id } });
    await w.softClose();
    await expect(w.close()).rejects.toThrow(/critical finding/i);
    expect((await w.read()).status).toBe("RECONCILED");
    await resolveFinding(w.waiverApprover, finding.id, "Checked with the bank: one was a reversal. No duplicate.");
    await w.close();
    expect((await w.read()).status).toBe("ARCHIVED");
  }, 180_000);
});

describe("an archived payroll", () => {
  it("is read-only: the database refuses any change to it", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    await w.close();
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { totalNet: { increment: 1 } } })).rejects.toThrow(/archived payroll cannot be changed/i);
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { status: "LOCKED" } })).rejects.toThrow();
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { archivedBy: "Someone else" } })).rejects.toThrow(/archived payroll cannot be changed/i);
    expect((await w.read()).status).toBe("ARCHIVED");
  }, 180_000);

  it("still counts as a posted payroll, so the reports, the ledger and the payslips keep it", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    await w.close();
    const { checks } = await evaluateClose(w.closer, w.accounting);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ status: "PASS" });
    expect(await db.payrollRun.count({ where: { organizationId: w.t.org.id, status: { in: (await import("@/lib/run-status")).runStatusesFrom("LOCKED") } } })).toBe(1);
  }, 180_000);

  it("cannot be tied out, and says to reopen the period", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    await w.close();
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/archived.*reopen the accounting period/i);
  }, 180_000);

  it("goes back to the status it had when the period is reopened with a reason, and is archived again at the next authorised close", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await w.softClose();
    await w.close();
    await expect(transitionPeriod(w.reopener, w.accounting.id, "REOPEN", "too short")).rejects.toThrow(/say why/i);
    expect((await w.read()).status).toBe("ARCHIVED");
    await w.reopen("A correction is needed to the July journals.");
    const run = await w.read();
    expect(run.status).toBe("RECONCILED");
    expect([run.archivedAt, run.archivedBy, run.archivedByUserId, run.archivedPeriodId]).toEqual([null, null, null, null]);
    const events = await listRunStatusEvents(w.locker, w.run.id);
    expect(events.slice(-2).map((e) => [e.fromStatus, e.toStatus])).toEqual([["RECONCILED", "ARCHIVED"], ["ARCHIVED", "RECONCILED"]]);
    expect(events.at(-1)!.reason).toMatch(/reopened.*correction is needed/i);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_UNARCHIVED" } })).toBe(1);
    // closed again by authorised people: archived again
    await w.softClose();
    await w.close();
    expect((await w.read()).status).toBe("ARCHIVED");
    expect((await listRunStatusEvents(w.locker, w.run.id)).filter((e) => e.toStatus === "ARCHIVED")).toHaveLength(2);
  }, 240_000);

  it("a waived payroll goes back to Paid on reopening, not to Reconciled", async () => {
    const w = await world({ paid: true, controlsOn: true });
    await w.waive();
    await w.softClose();
    await w.close();
    expect((await w.read()).status).toBe("ARCHIVED");
    await w.reopen();
    expect((await w.read()).status).toBe("PAID");
  }, 240_000);
});

describe("the database rules on archiving, on their own", () => {
  const archiveFields = (w: Awaited<ReturnType<typeof world>>) => ({ status: "ARCHIVED" as const, archivedAt: new Date(), archivedBy: "Someone", archivedByUserId: "u1", archivedPeriodId: w.accounting.id });

  it("refuse to archive a posted payroll that is neither reconciled nor waived", async () => {
    const w = await world({ paid: true });
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: archiveFields(w) })).rejects.toThrow(/not reconciled can be archived only when a waiver/i);
  }, 120_000);

  it("refuse to archive a payroll whose payment is not complete", async () => {
    const w = await world({ tiedOut: true });
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: archiveFields(w) })).rejects.toThrow(/payment is complete/i);
  }, 120_000);

  /** Two people in one batch; the first payment fails. Marked Reconciled directly, so that only the database's payment rule is under test. */
  async function sharedBatchOneFailed() {
    const w = await world({ banks: ["GTBank", "GTBank"] });
    const [first, second] = await db.paymentTransaction.findMany({ where: { batchId: w.batches[0].id }, orderBy: { amount: "desc" } });
    await recordPaymentOutcome(w.tier, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    const reconcile = () => db.payrollRun.update({ where: { id: w.run.id }, data: { status: "RECONCILED", tieOutBy: w.tier.name, tieOutByUserId: w.tier.userId, tieOutAt: new Date() } });
    const archive = () => db.payrollRun.update({ where: { id: w.run.id }, data: archiveFields(w) });
    return { ...w, first, second, reconcile, archive };
  }

  it("refuse to archive while the payment that replaced a failed one is not yet paid", async () => {
    const w = await sharedBatchOneFailed();
    await markBatchPaid(w.releaser, w.batches[0].id);
    await retryPayment(w.tier, w.first.id);
    await w.reconcile();
    await expect(w.archive()).rejects.toThrow(/payment is complete/i);
  }, 120_000);

  it("refuse to archive while a rejected payment stands beside a replaced one in the same batch", async () => {
    const w = await sharedBatchOneFailed();
    await recordPaymentOutcome(w.tier, w.second.id, "REJECTED", { reason: "Bank refused: account name does not match" });
    const retry = await retryPayment(w.tier, w.first.id);
    await markBatchPaid(w.releaser, retry.batchId);
    await w.reconcile();
    await expect(w.archive()).rejects.toThrow(/payment is complete/i);
  }, 120_000);

  it("refuse to archive a payroll with a critical finding open, or one that is not posted", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await raiseFinding(w.requester, w.run.id, "SUSPECTED_FRAUD", "A name on the payroll does not match any employee.", null);
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: archiveFields(w) })).rejects.toThrow(/open critical finding/i);
    const t = await isolatedOrg();
    const p = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-09", year: 2026, month: 9, startDate: day("2026-09-01"), endDate: day("2026-09-30") } });
    const draft = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: p.id, runNumber: 1, status: "CALCULATED", taxRuleVersion: "test" } });
    await expect(db.payrollRun.update({ where: { id: draft.id }, data: { status: "ARCHIVED", archivedAt: new Date(), archivedBy: "x", archivedByUserId: "u", archivedPeriodId: "p" } })).rejects.toThrow(/only a posted payroll/i);
  }, 120_000);

  it("refuse an Archived status without who, when and which period, and archiving details on a payroll that is not archived", async () => {
    const w = await world({ paid: true, tiedOut: true });
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { status: "ARCHIVED" } })).rejects.toThrow();
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { archivedBy: "Someone" } })).rejects.toThrow();
    expect((await w.read()).status).toBe("RECONCILED");
  }, 120_000);
});

describe("the link from a superseded payroll to its replacement", () => {
  async function two() {
    const t = await isolatedOrg();
    const p = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-10", year: 2026, month: 10, startDate: day("2026-10-01"), endDate: day("2026-10-31") } });
    const old = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: p.id, runNumber: 1, status: "CALCULATED", taxRuleVersion: "test" } });
    const fresh = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: p.id, runNumber: 2, status: "CALCULATED", taxRuleVersion: "test" } });
    return { t, p, old, fresh };
  }

  it("is set with the Superseded status, keeps both payrolls, and can never be changed", async () => {
    const { old, fresh } = await two();
    const third = await db.payrollRun.create({ data: { organizationId: old.organizationId, periodId: old.periodId, runNumber: 3, status: "CALCULATED", taxRuleVersion: "test" } });
    await db.payrollRun.update({ where: { id: old.id }, data: { status: "SUPERSEDED", supersededByRunId: fresh.id } });
    const read = await db.payrollRun.findUniqueOrThrow({ where: { id: old.id }, include: { supersededBy: true } });
    expect([read.status, read.supersededBy?.id]).toEqual(["SUPERSEDED", fresh.id]);
    await expect(db.payrollRun.update({ where: { id: old.id }, data: { supersededByRunId: third.id } })).rejects.toThrow(/cannot be changed/i);
    await expect(db.payrollRun.update({ where: { id: old.id }, data: { supersededByRunId: null } })).rejects.toThrow(/cannot be changed/i);
    expect(await db.payrollRun.count({ where: { id: { in: [old.id, fresh.id] } } })).toBe(2);
  }, 120_000);

  it("is refused on a payroll that is not superseded, or pointing at itself, or at another company's payroll", async () => {
    const { old, fresh } = await two();
    await expect(db.payrollRun.update({ where: { id: old.id }, data: { supersededByRunId: fresh.id } })).rejects.toThrow();
    await expect(db.payrollRun.update({ where: { id: old.id }, data: { status: "SUPERSEDED", supersededByRunId: old.id } })).rejects.toThrow();
    const foreign = (await two()).fresh;
    await expect(db.payrollRun.update({ where: { id: old.id }, data: { status: "SUPERSEDED", supersededByRunId: foreign.id } })).rejects.toThrow(/same company/i);
  }, 120_000);
});
