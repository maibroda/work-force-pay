import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import type { Ctx } from "@/lib/auth/context";
import { approveChange, requestChange, requestChangeCore } from "@/server/services/change-requests";
import { approveRun, lockRun, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, listBatches, markBatchPaid, reconcileBatch } from "@/server/services/payments";
import { applyOutcome, listPaymentExceptions, payAgainOptions, recordPaymentOutcome, resolvePaymentException, retryPayment } from "@/server/services/payment-integrity";
import { exportPaymentFile, paymentFilePreview } from "@/server/services/payment-file";
import { paymentStateOfRun, recordTieOut } from "@/server/services/payroll-tie-out";
import { approvePaidOutsideBank, requestPaidOutsideBank } from "@/server/services/paid-outside-bank";
import { isolatedOrg } from "../helpers";
import type { PaymentOutcome } from "@/lib/payroll/payment-outcome";

/**
 * Payroll controls P5 (docs/plans/payroll-payment-integrity-p5.md): money goes out only for the payroll that was approved; duplicates and missing bank details hold the
 * payments until someone who did not prepare or release them writes why it is fine; each payment has its own outcome and a batch or payroll is Paid only when none is
 * outstanding, failed or rejected. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
type Line = { bank?: string | null; account?: string | null; net?: number };
const BANKS = ["GTBank", "Access Bank", "Zenith Bank", "UBA"];

/** A payroll with one record per line, submitted, approved and (unless told otherwise) locked. No payment batches yet. */
async function world(lines: Line[] = [{}, {}], opts: { lock?: boolean } = {}) {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const releaser = t.ctx("FINANCE", null, 3);
  const other = t.ctx("FINANCE", null, 5);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: lines.length, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test" } });
  const records = [];
  const employees = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const net = l.net ?? 100000 + i;
    const e = await createEmployee(hr, { firstName: "Staff", lastName: `No${i + 1}`, employmentDate: "2025-01-01", categoryId: t.guardId });
    employees.push(e);
    records.push(
      await db.payrollRecord.create({
        data: {
          organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `Staff No${i + 1}`, categoryName: "Security Guard",
          bankName: l.bank === undefined ? BANKS[i % BANKS.length] : l.bank, accountNumber: l.account === undefined ? `01234567${String(i).padStart(2, "0")}` : l.account, accountName: `STAFF NO${i + 1}`,
          basisDays: 30, daysWorked: 30, monthlyGross: net, earnedGross: net, totalEarnings: net, pensionBase: 0, employeePension: 0, employerPension: 0,
          taxableIncome: net, paye: 0, totalDeductions: 0, netPay: net, employerCost: 120000, taxRuleVersion: "test", lines: [{ type: "EARNING", code: "BASIC", name: "Basic", amount: net }], locations: [],
        },
      }),
    );
  }
  await submitForApproval(prep, run.id);
  await approveRun(approver, run.id);
  if (opts.lock !== false) await lockRun(locker, run.id);
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  return { t, prep, approver, locker, releaser, other, run, records, employees, row };
}
type W = Awaited<ReturnType<typeof world>>;
const txns = (w: W) => db.paymentTransaction.findMany({ where: { batch: { runId: w.run.id } }, orderBy: { amount: "asc" } });

describe("what was approved is what gets paid", () => {
  it("is recorded at approval: how many people, the total net pay, and a fingerprint with no account number in it", async () => {
    const w = await world([{ net: 100000.55 }, { net: 99999.45, account: "0987654321" }], { lock: false });
    const r = await w.row();
    expect(r.approvedCount).toBe(2);
    expect(Number(r.approvedNet)).toBe(200000);
    expect(r.approvedFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(r.approvedFingerprint).not.toContain("0987654321");
    expect(r.approvedFingerprintAt).toBeInstanceOf(Date);
  }, 120_000);

  it("is not asked for a person with nothing to pay: only lines above zero count", async () => {
    const w = await world([{ net: 50000 }, { net: 0 }], { lock: false });
    expect((await w.row()).approvedCount).toBe(1);
  }, 120_000);

  it("lets an unchanged payroll be locked and have its batches made", async () => {
    const w = await world();
    const b = await createPaymentBatches(w.releaser, w.run.id);
    expect(b.length).toBe(2);
  }, 120_000);

  it("refuses to lock a payroll whose figures moved after approval, says what differs, and leaves it Approved", async () => {
    const w = await world([{}, {}], { lock: false });
    await db.payrollRecord.update({ where: { id: w.records[0].id }, data: { netPay: 150000 } });
    await expect(lockRun(w.locker, w.run.id)).rejects.toThrow(/not what was approved.*approved net pay was ₦200,001\.00 but ₦250,001\.00/s);
    expect((await w.row()).status).toBe("APPROVED");
  }, 120_000);

  it("refuses to lock when only an account changed (same count, same total)", async () => {
    const w = await world([{}, {}], { lock: false });
    await db.payrollRecord.update({ where: { id: w.records[0].id }, data: { accountNumber: "0999999999" } });
    await expect(lockRun(w.locker, w.run.id)).rejects.toThrow(/lines changed after approval/);
    expect((await w.row()).status).toBe("APPROVED");
  }, 120_000);

  it("refuses to make batches when a record changed after the lock, and writes no batch", async () => {
    const w = await world();
    await db.payrollRecord.update({ where: { id: w.records[1].id }, data: { bankName: "Wema Bank" } });
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow(/not what was approved/);
    expect(await db.paymentBatch.count({ where: { runId: w.run.id } })).toBe(0);
  }, 120_000);

  it("writes each refusal to the audit log: who tried, which step, and that the payroll did not match", async () => {
    const w = await world([{}, {}], { lock: false });
    await db.payrollRecord.update({ where: { id: w.records[0].id }, data: { netPay: 1 } });
    await expect(lockRun(w.locker, w.run.id)).rejects.toThrow();
    const a = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "PAYMENT_BLOCKED", entityId: w.run.id } });
    expect(a).toBeTruthy();
    expect(a!.userId).toBe(w.locker.userId);
    expect(a!.newValue).toMatchObject({ step: "lock", reason: "PAYROLL_CHANGED_AFTER_APPROVAL" });
    expect(JSON.stringify(a!.newValue)).not.toContain("0123456700");
  }, 120_000);

  it("leaves a payroll approved before P5 (no fingerprint) exactly as it was: it locks and its batches are made", async () => {
    const w = await world([{}, {}], { lock: false });
    await db.payrollRun.update({ where: { id: w.run.id }, data: { approvedFingerprint: null, approvedCount: null, approvedNet: null, approvedFingerprintAt: null } });
    await db.payrollRecord.update({ where: { id: w.records[0].id }, data: { accountNumber: "0999999999" } }); // would be refused if it had a fingerprint
    await lockRun(w.locker, w.run.id);
    expect((await createPaymentBatches(w.releaser, w.run.id)).length).toBe(2);
  }, 120_000);

  it("is checked again at release: batches that no longer add up to what was approved are not released", async () => {
    const w = await world();
    const [b] = await createPaymentBatches(w.releaser, w.run.id);
    const one = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: b.id } });
    await db.paymentTransaction.update({ where: { id: one.id }, data: { amount: 1 } });
    await expect(markBatchPaid(w.releaser, b.id)).rejects.toThrow(/do not match the approved payroll/);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
  }, 120_000);
});

describe("a payment hold", () => {
  it("is put on a payroll when one account number is used by two different people, and no batch is made", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456789" }, { bank: "GTBank", account: "0123456789" }, {}]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow(/payment hold.*used by different employees/is);
    expect(await db.paymentBatch.count({ where: { runId: w.run.id } })).toBe(0);
    const open = await listPaymentExceptions(w.releaser, w.run.id);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ category: "SHARED_ACCOUNT", severity: "CRITICAL", status: "OPEN" });
    expect(JSON.stringify(open[0].detail)).not.toContain("0123456789");
    expect((open[0].detail as { employeeIds: string[] }).employeeIds.sort()).toEqual([w.employees[0].id, w.employees[1].id].sort());
  }, 120_000);

  it("is not raised twice for the same problem, however many times batches are tried", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    for (let i = 0; i < 3; i++) await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow(/payment hold/i);
    expect(await db.paymentException.count({ where: { runId: w.run.id } })).toBe(1);
  }, 120_000);

  it("is put on a person with no account number, a malformed one, or no bank", async () => {
    const w = await world([{ account: null }, { account: "12345" }, { bank: null }, {}]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow(/payment hold/i);
    const open = await listPaymentExceptions(w.releaser, w.run.id);
    expect(open.map((e) => e.category)).toEqual(["NO_BANK_DETAILS", "NO_BANK_DETAILS", "NO_BANK_DETAILS"]);
  }, 120_000);

  it("is written to the audit log with the ids of the exceptions and no account number", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const a = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "PAYMENT_HOLD_RAISED", entityId: w.run.id } });
    expect(a).toBeTruthy();
    expect(JSON.stringify(a!.newValue)).not.toContain("0123456789");
  }, 120_000);

  it("needs a written reason to release, from someone who did not prepare the payroll", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    await expect(resolvePaymentException(w.other, ex.id, "ok")).rejects.toThrow(/at least 10/);
    const asPreparer = { ...w.t.ctx("FINANCE", null, 7), userId: w.prep.userId };
    await expect(resolvePaymentException(asPreparer, ex.id, "Joint account, HR letter on file")).rejects.toThrow(/prepared or submitted/i);
    await expect(resolvePaymentException(w.t.ctx("HR_ADMIN", null, 1), ex.id, "Joint account, HR letter on file")).rejects.toThrow(); // no payment right
    expect((await db.paymentException.findUniqueOrThrow({ where: { id: ex.id } })).status).toBe("OPEN");
  }, 120_000);

  it("is released by a written reason, which is kept with the name and time, and then batches can be made and the problem is not raised again", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    await resolvePaymentException(w.other, ex.id, "Joint account, confirmed by an HR letter on file");
    const row = await db.paymentException.findUniqueOrThrow({ where: { id: ex.id } });
    expect(row).toMatchObject({ status: "RESOLVED", resolvedByUserId: w.other.userId, resolution: "Joint account, confirmed by an HR letter on file" });
    expect(row.resolvedAt).toBeInstanceOf(Date);
    expect((await createPaymentBatches(w.releaser, w.run.id)).length).toBe(1);
    expect(await db.paymentException.count({ where: { runId: w.run.id } })).toBe(1);
    const a = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "PAYMENT_HOLD_RESOLVED", entityId: ex.id } });
    expect(a).toBeTruthy();
  }, 120_000);

  it("cannot be resolved twice, and a resolved one cannot be changed or removed in the database", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    await resolvePaymentException(w.other, ex.id, "Joint account, confirmed by an HR letter on file");
    await expect(resolvePaymentException(w.other, ex.id, "Resolving it a second time")).rejects.toThrow(/already resolved/i);
    await expect(db.paymentException.update({ where: { id: ex.id }, data: { resolution: "Rewritten history, long enough" } })).rejects.toThrow(/cannot be changed/);
    await expect(db.paymentException.delete({ where: { id: ex.id } })).rejects.toThrow(/cannot be removed/);
  }, 120_000);

  it("never lets what was raised be changed, even while it is open", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    await expect(db.paymentException.update({ where: { id: ex.id }, data: { category: "NO_BANK_DETAILS" } })).rejects.toThrow(/cannot be changed/);
    await expect(db.paymentException.update({ where: { id: ex.id }, data: { status: "RESOLVED" } })).rejects.toThrow(); // resolving needs who, when and a reason
  }, 120_000);

  it("holds the release of a batch while an exception is open on its payroll", async () => {
    const w = await world();
    const [b] = await createPaymentBatches(w.releaser, w.run.id);
    await db.paymentException.create({ data: { organizationId: w.t.org.id, runId: w.run.id, key: "TEST:1", category: "SHARED_ACCOUNT", severity: "CRITICAL", detail: {}, raisedBy: "x", raisedByUserId: "x" } });
    await expect(markBatchPaid(w.releaser, b.id)).rejects.toThrow(/payment hold/i);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
  }, 120_000);

  it("holds a payroll approved before P5 just the same (the hold does not depend on a fingerprint)", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }], { lock: false });
    await db.payrollRun.update({ where: { id: w.run.id }, data: { approvedFingerprint: null, approvedCount: null, approvedNet: null } });
    await lockRun(w.locker, w.run.id);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow(/payment hold/i);
  }, 120_000);

  it("is never visible to another company", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    const o = await isolatedOrg();
    const intruder = o.ctx("FINANCE", null, 9);
    await expect(listPaymentExceptions(intruder, w.run.id)).rejects.toThrow(/not found/i);
    await expect(resolvePaymentException(intruder, ex.id, "Joint account, confirmed by an HR letter on file")).rejects.toThrow(/not found/i);
  }, 120_000);

  it("may be resolved by the platform administrator, who holds the payment right since 2026-12-31 and follows the same separation rules", async () => {
    const w = await world([{ account: "0123456789", bank: "GTBank" }, { account: "0123456789", bank: "GTBank" }]);
    await expect(createPaymentBatches(w.releaser, w.run.id)).rejects.toThrow();
    const [ex] = await listPaymentExceptions(w.releaser, w.run.id);
    const platform = { ...w.t.ctx("SUPER_ADMIN", null, 1) };
    await resolvePaymentException(platform, ex.id, "Joint account, confirmed by an HR letter on file");
    expect((await db.paymentException.findUniqueOrThrow({ where: { id: ex.id } })).resolvedByUserId).toBe(platform.userId);
  }, 120_000);
});

async function released(w: W) {
  const batches = await createPaymentBatches(w.releaser, w.run.id);
  return batches;
}

describe("each payment has its own outcome", () => {
  it("lets a batch be marked paid as a whole, which gives every payment a PAID outcome with 'batch released' as the source", async () => {
    const w = await world();
    const batches = await released(w);
    for (const b of batches) await markBatchPaid(w.releaser, b.id);
    expect((await txns(w)).every((t) => t.status === "PAID")).toBe(true);
    const ev = await db.paymentOutcomeEvent.findMany({ where: { organizationId: w.t.org.id } });
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.outcome === "PAID" && e.source === "BATCH_RELEASE" && e.byUserId === w.releaser.userId)).toBe(true);
    expect((await w.row()).status).toBe("PAID");
  }, 120_000);

  it("keeps a batch with a failed payment open: marking the rest paid does not make the batch, or the payroll, Paid", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }, { bank: "GTBank", account: "0123456722" }]);
    const [b] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: account frozen" });
    await markBatchPaid(w.releaser, b.id);
    const after = await txns(w);
    expect(after.filter((t) => t.status === "PAID")).toHaveLength(2);
    expect(after.find((t) => t.id === first.id)!.status).toBe("FAILED");
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("FAILED");
    expect((await w.row()).status).toBe("LOCKED");
  }, 120_000);

  it("keeps a rejected payment outstanding too, and a rejected payment cannot be retried", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    const [b] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "REJECTED", { reason: "Bank refused: account name does not match" });
    await markBatchPaid(w.releaser, b.id);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("FAILED");
    await expect(retryPayment(w.other, first.id)).rejects.toThrow(/only a failed payment can be tried again/i);
    expect((await w.row()).status).toBe("LOCKED");
  }, 120_000);

  it("tries a failed payment again as a NEW payment in a new batch, and the payroll is Paid once that one is paid", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    const [b] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, b.id);
    const retry = await retryPayment(w.other, first.id);
    expect(retry.status).toBe("PENDING");
    expect(retry.retryOfId).toBe(first.id);
    expect(Number(retry.amount)).toBe(Number(first.amount));
    expect(retry.batchId).not.toBe(b.id);
    expect((await db.paymentTransaction.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("FAILED"); // the failed one stays as it was
    expect((await w.row()).status).toBe("LOCKED");
    await markBatchPaid(w.releaser, retry.batchId);
    expect((await w.row()).status).toBe("PAID");
  }, 120_000);

  it("does not let a payment be tried again twice at once", async () => {
    const w = await world([{ bank: "GTBank" }]);
    const [b] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await retryPayment(w.other, first.id);
    await expect(retryPayment(w.other, first.id)).rejects.toThrow(/already been tried again/i);
    expect(b.id).toBeTruthy();
  }, 120_000);

  it("needs a reason for a manual outcome, never changes a paid payment, and lets a failed one be confirmed paid late", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    await released(w);
    const [first, second] = await txns(w);
    await expect(recordPaymentOutcome(w.other, first.id, "FAILED", { reason: " " })).rejects.toThrow(/reason/i);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await recordPaymentOutcome(w.other, first.id, "PAID", { reason: "Bank confirmed late by phone, reference on file", evidence: "LATE-REF-1" });
    await recordPaymentOutcome(w.other, second.id, "PAID", { evidence: "STMT-77", reason: "Confirmed by phone with the bank" });
    await expect(recordPaymentOutcome(w.other, second.id, "FAILED", { reason: "Changed my mind about this" })).rejects.toThrow(/cannot be given/i);
    const ev = await db.paymentOutcomeEvent.findMany({ where: { transactionId: first.id }, orderBy: { createdAt: "asc" } });
    expect(ev.map((e) => e.outcome)).toEqual(["FAILED", "PAID"]);
    expect(ev[1]).toMatchObject({ source: "MANUAL", evidence: "LATE-REF-1", byUserId: w.other.userId });
  }, 120_000);

  it("refuses a manual outcome from the person who released the batch", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    const [b] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, b.id);
    await expect(recordPaymentOutcome(w.releaser, first.id, "PAID", { reason: "Bank confirmed late, reference on file" })).rejects.toThrow(/released this batch/i);
  }, 120_000);

  it("refuses a bank reference that another payment already carries", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    await released(w);
    const [first, second] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "PAID", { evidence: "REF-1", reason: "Confirmed by phone with the bank" });
    await expect(recordPaymentOutcome(w.other, second.id, "PAID", { evidence: "REF-1", reason: "Confirmed by phone with the bank" })).rejects.toThrow(/already used/i);
  }, 120_000);

  it("keeps the history of outcomes: it cannot be changed or removed in the database", async () => {
    const w = await world([{ bank: "GTBank" }]);
    await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    const ev = await db.paymentOutcomeEvent.findFirstOrThrow({ where: { transactionId: first.id } });
    await expect(db.paymentOutcomeEvent.update({ where: { id: ev.id }, data: { outcome: "PAID" } })).rejects.toThrow(/cannot be changed or removed/);
    await expect(db.paymentOutcomeEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/cannot be changed or removed/);
  }, 120_000);

  it("is audited, with the transaction id and the outcome and never the account number or amount", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456789" }]);
    await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    const a = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, action: "PAYMENT_OUTCOME_RECORDED", entityId: first.id } });
    expect(a).toBeTruthy();
    expect(a!.newValue).toMatchObject({ outcome: "FAILED", source: "MANUAL" });
    expect(JSON.stringify(a!.newValue)).not.toContain("0123456789");
  }, 120_000);

  it("is private to the company and needs the payment right", async () => {
    const w = await world([{ bank: "GTBank" }]);
    await released(w);
    const [first] = await txns(w);
    const o = await isolatedOrg();
    await expect(recordPaymentOutcome(o.ctx("FINANCE", null, 9), first.id, "FAILED", { reason: "Bank returned the transfer: timeout" })).rejects.toThrow(/not found/i);
    await expect(recordPaymentOutcome(w.t.ctx("HR_ADMIN", null, 1), first.id, "FAILED", { reason: "Bank returned the transfer: timeout" })).rejects.toThrow();
    // the platform administrator holds the payment right since 2026-12-31
    await recordPaymentOutcome(w.t.ctx("SUPER_ADMIN", null, 1), first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
  }, 120_000);
});

describe("a bank statement gives each payment its outcome, in whole kobo", () => {
  it("matches on account and exact amount, reads a status column, and records each outcome", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456701", net: 100000.55 }, { bank: "GTBank", account: "0123456702", net: 99999.45 }, { bank: "GTBank", account: "0123456703", net: 50000 }]);
    const [b] = await released(w);
    const csv = ["account_number,amount,reference,status", "0123456701,100000.55,STM-1,PAID", "0123456702,99999.45,STM-2,REJECTED", "0123456703,50000.00,STM-3,FAILED"].join("\n");
    const r = await reconcileBatch(w.other, b.id, csv);
    expect(r.matched).toBe(3);
    const t = await txns(w);
    const by = (a: string) => t.find((x) => x.accountNumber === a)!;
    expect(by("0123456701")).toMatchObject({ status: "PAID", reconciled: true, bankReference: "STM-1" });
    expect(by("0123456702")).toMatchObject({ status: "REJECTED", reconciled: true, bankReference: "STM-2" });
    expect(by("0123456703")).toMatchObject({ status: "FAILED", reconciled: true, bankReference: "STM-3" });
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("FAILED");
    const ev = await db.paymentOutcomeEvent.findMany({ where: { organizationId: w.t.org.id } });
    expect(ev.every((e) => e.source === "BANK_STATEMENT")).toBe(true);
  }, 120_000);

  it("does not match an amount that is a kobo out (it is not a decimal 'close enough')", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456701", net: 100000.55 }]);
    const [b] = await released(w);
    const r = await reconcileBatch(w.other, b.id, "account_number,amount\n0123456701,100000.54");
    expect(r.matched).toBe(0);
    expect(r.unmatchedStatementLines).toHaveLength(1);
  }, 120_000);

  it("still works without a status column: the line is matched and ticked, and the payment is left as it was", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456701", net: 100000.55 }]);
    const [b] = await released(w);
    const r = await reconcileBatch(w.other, b.id, "account_number,amount\n0123456701,100000.55");
    expect(r.matched).toBe(1);
    const [t] = await txns(w);
    expect(t).toMatchObject({ reconciled: true, status: "PENDING" });
  }, 120_000);

  it("gives a line with a status to the payment that can take it, when two share an account and amount and were both ticked", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456701", net: 50000 }, { bank: "GTBank", account: "0123456702", net: 50000 }]);
    const [b] = await released(w);
    // both on one account (one row at a time: a sealed number cannot be set on many rows at once)
    const [one, two] = await db.paymentTransaction.findMany({ where: { batchId: b.id }, orderBy: { id: "asc" } });
    for (const t of [one, two]) await db.paymentTransaction.update({ where: { id: t.id }, data: { accountNumber: "0123456701" } });
    await reconcileBatch(w.other, b.id, "account_number,amount\n0123456701,50000.00\n0123456701,50000.00");
    await recordPaymentOutcome(w.other, one.id, "REJECTED", { reason: "Bank refused the account" });
    expect((await reconcileBatch(w.other, b.id, "account_number,amount,status\n0123456701,50000.00,PAID")).matched).toBe(1);
    expect((await db.paymentTransaction.findUniqueOrThrow({ where: { id: two.id } })).status).toBe("PAID");
  }, 120_000);

  it("refuses a status it does not understand, and changes nothing", async () => {
    const w = await world([{ bank: "GTBank", account: "0123456701", net: 100000.55 }]);
    const [b] = await released(w);
    await expect(reconcileBatch(w.other, b.id, "account_number,amount,status\n0123456701,100000.55,maybe")).rejects.toThrow(/status "maybe"/i);
    const [t] = await txns(w);
    expect(t).toMatchObject({ reconciled: false, status: "PENDING" });
  }, 120_000);
});

// Founder decision 2026-12-26 (option B2): a payment that was tried again and is then reported paid after all is recorded, because that is what the bank says, and it holds the
// payroll's payments until someone independent writes why. The person may have been paid twice.
describe("a payment that was tried again and is then reported paid", () => {
  async function failedOnce() {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    const [batch] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, batch.id);
    return { ...w, batch, first };
  }
  async function retried() {
    const w = await failedOnce();
    const retry = await retryPayment(w.other, w.first.id);
    const paidLate = () => recordPaymentOutcome(w.other, w.first.id, "PAID", { reason: "Bank confirmed late, reference on file", evidence: "LATE-REF-9" });
    const holds = () => db.paymentException.findMany({ where: { runId: w.run.id } });
    const status = async (id: string) => (await db.paymentTransaction.findUniqueOrThrow({ where: { id } })).status;
    return { ...w, retry, paidLate, holds, status };
  }

  it("is recorded and holds the payroll, when marked by hand: ids only, and audited", async () => {
    const w = await retried();
    await w.paidLate();
    expect(await w.status(w.first.id)).toBe("PAID");
    const holds = await w.holds();
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ category: "REPLACED_PAYMENT_PAID", severity: "CRITICAL", status: "OPEN", key: `REPLACED_PAYMENT_PAID:${w.first.id}`, raisedByUserId: w.other.userId });
    expect(holds[0].detail).toEqual({ employeeIds: [w.first.employeeId], recordIds: [w.first.recordId], transactionIds: [w.first.id, w.retry.id] });
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "PAYMENT_HOLD_RAISED", entityId: w.run.id } })).toBe(1);
  }, 120_000);

  it("is recorded and holds the payroll, when a bank statement says so", async () => {
    const w = await retried();
    const csv = ["account_number,amount,reference,status", `${w.first.accountNumber},${w.first.amount.toFixed(2)},STM-9,PAID`].join("\n");
    await reconcileBatch(w.other, w.batch.id, csv);
    expect(await w.status(w.first.id)).toBe("PAID");
    expect((await w.holds()).map((h) => h.category)).toEqual(["REPLACED_PAYMENT_PAID"]);
  }, 120_000);

  it("stops the new payment being marked paid by hand too, while the hold is open", async () => {
    const w = await retried();
    await w.paidLate();
    await expect(recordPaymentOutcome(w.other, w.retry.id, "PAID", { reason: "Bank says it went through" })).rejects.toThrow(/payment hold/i);
    expect(await w.status(w.retry.id)).toBe("PENDING");
  }, 120_000);

  it("still records a statement naming both the replaced payment and another waiting one, then holds the payroll", async () => {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    await released(w);
    const [first, second] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await retryPayment(w.other, first.id);
    const line = (t: typeof first, ref: string) => `${t.accountNumber},${t.amount.toFixed(2)},${ref},PAID`;
    const res = await reconcileBatch(w.other, first.batchId, ["account_number,amount,reference,status", line(first, "STM-A"), line(second, "STM-B")].join("\n"));
    expect(res.matched).toBe(2);
    const after = await db.paymentTransaction.findMany({ where: { id: { in: [first.id, second.id] } }, select: { status: true } });
    expect(after.map((t) => t.status)).toEqual(["PAID", "PAID"]);
    expect(await db.paymentException.count({ where: { runId: w.run.id, status: "OPEN" } })).toBe(1);
  }, 120_000);

  it("stops the new payment being released until someone who did not release the payroll writes why", async () => {
    const w = await retried();
    await w.paidLate();
    await expect(markBatchPaid(w.releaser, w.retry.batchId)).rejects.toThrow(/payment hold/i);
    expect(await w.status(w.retry.id)).toBe("PENDING");
    const [hold] = await w.holds();
    await expect(resolvePaymentException(w.releaser, hold.id, "The bank reversed the first transfer.")).rejects.toThrow(/someone else/i);
    await resolvePaymentException(w.locker, hold.id, "The bank reversed the first transfer.");
    await markBatchPaid(w.releaser, w.retry.batchId);
    expect(await w.status(w.retry.id)).toBe("PAID");
  }, 120_000);

  it("stops a bank payment file, which would list the new payment", async () => {
    const w = await retried();
    await w.paidLate();
    expect((await paymentFilePreview(w.releaser, w.run.id)).closedReason).toMatch(/payment hold/i);
    await expect(exportPaymentFile(w.releaser, w.run.id)).rejects.toThrow(/payment hold/i);
    expect(await db.paymentFileExport.count({ where: { runId: w.run.id } })).toBe(0);
  }, 120_000);

  it("is raised after the new payment was paid as well, and the payroll is not tied out until the hold is released", async () => {
    const w = await retried();
    await markBatchPaid(w.releaser, w.retry.batchId);
    await w.paidLate();
    const [hold] = await w.holds();
    expect(hold).toMatchObject({ category: "REPLACED_PAYMENT_PAID", status: "OPEN" });
    await expect(recordTieOut(w.other, w.run.id)).rejects.toThrow(/payment hold/i);
    expect((await w.row()).status).toBe("PAID");
    await resolvePaymentException(w.locker, hold.id, "Paid twice: to be recovered from next month's pay.");
    await recordTieOut(w.other, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("is raised once: a later confirmation of the same payment does not open a released hold again", async () => {
    const w = await retried();
    await recordPaymentOutcome(w.other, w.first.id, "PAID", { reason: "Bank phoned: it did go through" });
    const [hold] = await w.holds();
    await resolvePaymentException(w.locker, hold.id, "The bank reversed the second transfer.");
    await w.paidLate();
    expect((await w.holds()).map((h) => h.status)).toEqual(["RESOLVED"]);
  }, 120_000);

  it("is not raised for a late payment that was never tried again", async () => {
    const w = await failedOnce();
    await recordPaymentOutcome(w.other, w.first.id, "PAID", { reason: "Bank confirmed late, reference on file", evidence: "LATE-REF-9" });
    expect(await db.paymentException.count({ where: { runId: w.run.id } })).toBe(0);
    expect((await w.row()).status).toBe("PAID");
  }, 120_000);

  it("cannot be tried again while it is being recorded as paid at the same moment", async () => {
    const w = await failedOnce();
    let finish!: () => void;
    let written!: () => void;
    const hold = new Promise<void>((r) => (finish = r));
    const isWritten = new Promise<void>((r) => (written = r));
    const paying = db.$transaction(
      async (tx) => {
        await applyOutcome(tx, w.other, w.first.id, "PAID", { source: "MANUAL", evidence: "LATE-REF-9", reason: "Bank confirmed late" });
        written();
        await hold;
      },
      { timeout: 60_000 },
    );
    await isWritten;
    const again = retryPayment(w.other, w.first.id).then(
      () => "tried again",
      (e: Error) => e.message,
    );
    await new Promise((r) => setTimeout(r, 1500)); // time for the retry to reach the payment that is being written
    finish();
    await paying;
    expect(await again).toMatch(/changed|only a failed/i);
    expect(await db.paymentTransaction.count({ where: { retryOfId: w.first.id } })).toBe(0);
  }, 120_000);
});

/** docs/plans/rejected-payment-closeout.md: the bank refused the payment because the details were wrong. Invented data only. */
describe("a payment the bank rejected can be paid again once the bank details are corrected", () => {
  const CORRECTED = { bankName: "Access Bank", accountNumber: "0999000111", accountName: "STAFF NO ONE" };

  async function rejected() {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    // the employee's own record holds what the payroll was calculated with
    const [employee] = w.employees;
    await db.employee.update({ where: { id: employee.id }, data: { bankName: "GTBank", accountNumber: "0123456700", accountName: "STAFF NO1" } });
    const [batch] = await released(w);
    const [first] = await txns(w);
    await recordPaymentOutcome(w.other, first.id, "REJECTED", { reason: "Bank refused: account name does not match" });
    await markBatchPaid(w.releaser, batch.id);
    const request = (by = w.t.ctx("HR_ADMIN", null, 2)) => requestChange(by, employee.id, "BANK", CORRECTED, "The bank refused the old account");
    const approve = (id: string) => approveChange(w.t.ctx("HR_ADMIN", null, 3), id);
    const corrected = async () => approve((await request()).id);
    return { ...w, employee, batch, first, request, approve, corrected };
  }
  const paymentsOf = (w: { run: { id: string } }) => db.paymentTransaction.count({ where: { batch: { runId: w.run.id } } });

  // docs/plans/leaver-rejected-payment.md
  const leave = (id: string) => db.employee.update({ where: { id }, data: { status: "RESIGNED" } });
  const signIn = async (c: Ctx) => {
    await db.user.create({ data: { id: c.userId, organizationId: c.orgId, email: c.email, name: c.name, passwordHash: "not-a-password", role: c.role, employeeId: c.employeeId } });
    return c;
  };

  it("can be, for a person who has left since", async () => {
    const w = await rejected();
    await leave(w.employee.id);
    await w.approve((await w.request(await signIn(w.t.ctx("HR_ADMIN", null, 2)))).id);
    const again = await retryPayment(w.other, w.first.id);
    expect(again).toMatchObject({ retryOfId: w.first.id, accountNumber: CORRECTED.accountNumber });
    // and on to the end: released, the payroll reads Paid and ties out
    await markBatchPaid(w.releaser, again.batchId);
    expect((await w.row()).status).toBe("PAID");
    await recordTieOut(w.other, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("may be asked for a leaver only by someone who manages employees, not the leaver or the client's HR contact", async () => {
    const w = await rejected();
    await leave(w.employee.id);
    const themself = w.t.ctx("EMPLOYEE", w.employee.id, 1);
    await expect(w.request(themself)).rejects.toThrow(/has left/i);
    const clientHr = w.t.ctx("CLIENT_HR", null, 1);
    await expect(requestChangeCore(clientHr, w.employee.id, "BANK", CORRECTED, "Asked by the client")).rejects.toThrow(/has left/i);
  }, 120_000);

  it("does not approve, for a leaver, a request the person made while still employed", async () => {
    const w = await rejected();
    const themself = await signIn(w.t.ctx("EMPLOYEE", w.employee.id, 1));
    const asked = await w.request(themself);
    await leave(w.employee.id);
    await expect(w.approve(asked.id)).rejects.toThrow(/has left/i);
  }, 120_000);

  it("does not approve once the leaver has been paid again", async () => {
    const w = await rejected();
    const staff = await signIn(w.t.ctx("HR_ADMIN", null, 2));
    await w.corrected();
    const second = await requestChange(staff, w.employee.id, "BANK", { ...CORRECTED, accountNumber: "0999000333" }, "A further correction");
    await retryPayment(w.other, w.first.id);
    await leave(w.employee.id);
    await expect(w.approve(second.id)).rejects.toThrow(/has left/i);
  }, 120_000);

  it("changes nothing else for a person who has left", async () => {
    const w = await rejected();
    await leave(w.employee.id);
    await expect(requestChange(w.t.ctx("HR_ADMIN", null, 2), w.employee.id, "TAX", { taxId: "TAX-LEFT-1", annualRent: 0 }, "Asked after leaving")).rejects.toThrow(/has left/i);
  }, 120_000);

  it("keeps bank details closed for a leaver with no rejected payment", async () => {
    const w = await rejected();
    const [, other] = w.employees;
    await leave(other.id);
    await expect(requestChange(w.t.ctx("HR_ADMIN", null, 2), other.id, "BANK", CORRECTED, "Asked after leaving")).rejects.toThrow(/has left/i);
  }, 120_000);

  it("closes them again once the leaver has been paid again", async () => {
    const w = await rejected();
    await w.corrected();
    await retryPayment(w.other, w.first.id);
    await leave(w.employee.id);
    await expect(requestChange(w.t.ctx("HR_ADMIN", null, 2), w.employee.id, "BANK", { ...CORRECTED, accountNumber: "0999000333" }, "Asked after leaving")).rejects.toThrow(/has left/i);
  }, 120_000);

  it("makes a new payment of the same amount to the corrected account, and leaves the rejected one as it was", async () => {
    const w = await rejected();
    await w.corrected();
    const again = await retryPayment(w.other, w.first.id);
    expect(again).toMatchObject({ retryOfId: w.first.id, status: "PENDING", bankName: CORRECTED.bankName, accountNumber: CORRECTED.accountNumber, accountName: CORRECTED.accountName });
    expect(Number(again.amount)).toBe(Number(w.first.amount));
    expect(await db.paymentTransaction.findUniqueOrThrow({ where: { id: w.first.id } })).toMatchObject({ status: "REJECTED", accountNumber: "0123456700" });
    // the locked payroll itself is not touched
    expect(await db.payrollRecord.findUniqueOrThrow({ where: { id: w.records[0].id } })).toMatchObject({ accountNumber: "0123456700" });
  }, 120_000);

  it("lists the corrected account in the bank file", async () => {
    const w = await rejected();
    await w.corrected();
    await retryPayment(w.other, w.first.id);
    const rows = JSON.stringify((await paymentFilePreview(w.releaser, w.run.id)).rows);
    expect(rows).toContain(CORRECTED.accountNumber);
    expect(rows).not.toContain("0123456700");
  }, 120_000);

  it("leaves the payroll Paid once the new payment is paid, so it can be tied out", async () => {
    const w = await rejected();
    await w.corrected();
    const again = await retryPayment(w.other, w.first.id);
    await markBatchPaid(w.releaser, again.batchId);
    expect((await w.row()).status).toBe("PAID");
    await recordTieOut(w.other, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("is refused until a second person has approved the new details, even if they were typed straight onto the record", async () => {
    const w = await rejected();
    await expect(retryPayment(w.other, w.first.id)).rejects.toThrow(/approved/i);
    await db.employee.update({ where: { id: w.employee.id }, data: CORRECTED });
    await expect(retryPayment(w.other, w.first.id)).rejects.toThrow(/approved/i);
    await db.employee.update({ where: { id: w.employee.id }, data: { bankName: "GTBank", accountNumber: "0123456700", accountName: "STAFF NO1" } });
    const request = await w.request();
    await expect(retryPayment(w.other, w.first.id)).rejects.toThrow(/approved/i);
    expect(await paymentsOf(w)).toBe(2);
    await w.approve(request.id);
    await retryPayment(w.other, w.first.id);
    expect(await paymentsOf(w)).toBe(3);
  }, 120_000);

  it("is refused to the person who asked for the change", async () => {
    const w = await rejected();
    await w.approve((await w.request(w.locker)).id);
    await expect(retryPayment(w.locker, w.first.id)).rejects.toThrow(/you asked for/i);
    expect(await paymentsOf(w)).toBe(2);
    await retryPayment(w.other, w.first.id);
    expect(await paymentsOf(w)).toBe(3);
  }, 120_000);

  it("is audited with the change that allowed it, and no account number", async () => {
    const w = await rejected();
    const request = await w.request();
    await w.approve(request.id);
    const again = await retryPayment(w.other, w.first.id);
    const a = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PAYMENT_RETRY", entityId: again.id } });
    expect(a.userId).toBe(w.other.userId);
    expect(a.newValue).toMatchObject({ retryOf: w.first.id, after: "REJECTED", changeRequestId: request.id });
    expect(JSON.stringify(a.newValue)).not.toMatch(/0999000111|0123456700/);
  }, 120_000);

  it("is not open to another company, and waits while the payroll has a payment hold", async () => {
    const w = await rejected();
    await w.corrected();
    const elsewhere = await isolatedOrg();
    await expect(retryPayment(elsewhere.ctx("FINANCE"), w.first.id)).rejects.toThrow(/not found/i);
    expect(await payAgainOptions(elsewhere.ctx("FINANCE"), [w.first.id])).toEqual({});
    await db.paymentException.create({ data: { organizationId: w.t.org.id, runId: w.run.id, key: "SHARED_ACCOUNT:test", category: "SHARED_ACCOUNT", severity: "CRITICAL", raisedBy: "Test", raisedByUserId: "test" } });
    await expect(retryPayment(w.other, w.first.id)).rejects.toThrow(/payment hold/i);
    expect(await paymentsOf(w)).toBe(2);
  }, 120_000);

  it("needs a fresh correction if the new payment is rejected as well", async () => {
    const w = await rejected();
    await w.corrected();
    const again = await retryPayment(w.other, w.first.id);
    await recordPaymentOutcome(w.other, again.id, "REJECTED", { reason: "Bank refused: account is closed" });
    await expect(retryPayment(w.other, again.id)).rejects.toThrow(/approved/i);
    const second = await requestChange(w.t.ctx("HR_ADMIN", null, 2), w.employee.id, "BANK", { ...CORRECTED, accountNumber: "0999000222" }, "The second account was closed");
    await w.approve(second.id);
    expect(await retryPayment(w.other, again.id)).toMatchObject({ retryOfId: again.id, accountNumber: "0999000222" });
  }, 120_000);

  it("tells the screen which rejected payment can be paid again, to which account, or why not", async () => {
    const w = await rejected();
    expect((await payAgainOptions(w.other, [w.first.id]))[w.first.id]).toMatchObject({ problem: expect.stringMatching(/approved/i) });
    await w.corrected();
    expect((await payAgainOptions(w.other, [w.first.id]))[w.first.id]).toEqual({ accountLast4: "0111" });
    await retryPayment(w.other, w.first.id);
    expect(await payAgainOptions(w.other, [w.first.id])).toEqual({});
  }, 120_000);
});

// docs/plans/returned-salary-payment.md
describe("a salary the bank sends back after it was paid", () => {
  const RETURN = { reason: "Bank sent the salary back: account closed", evidence: "RTN-2026-0001" };
  const CORRECTED = { bankName: "Access Bank", accountNumber: "0999000111", accountName: "STAFF NO ONE" };
  // "RETURNED" is not one of the outcomes yet; the cast goes when it is
  const giveBack = (by: Ctx, id: string, details = RETURN) => recordPaymentOutcome(by, id, "RETURNED" as PaymentOutcome, details);

  async function paidInFull() {
    const w = await world([{ bank: "GTBank" }, { bank: "GTBank", account: "0123456711" }]);
    const [employee] = w.employees;
    await db.employee.update({ where: { id: employee.id }, data: { bankName: "GTBank", accountNumber: "0123456700", accountName: "STAFF NO1" } });
    const [batch] = await released(w);
    await markBatchPaid(w.releaser, batch.id);
    const [first, second] = await txns(w);
    const payment = () => db.paymentTransaction.findUniqueOrThrow({ where: { id: first.id } });
    const correct = async (by = w.t.ctx("HR_ADMIN", null, 2)) => {
      const asked = await requestChange(by, employee.id, "BANK", CORRECTED, "The bank sent the salary back");
      await approveChange(w.t.ctx("HR_ADMIN", null, 3), asked.id);
    };
    const payer = w.t.ctx("FINANCE", null, 6);
    return { ...w, employee, batch, first, second, payment, correct, payer };
  }

  it("cannot be recorded by the person whose salary it is, and can by someone else", async () => {
    const w = await paidInFull();
    await expect(giveBack({ ...w.other, employeeId: w.first.employeeId }, w.first.id)).rejects.toThrow(/your own salary/i);
    expect((await w.payment()).status).toBe("PAID");
    await giveBack({ ...w.other, employeeId: w.second.employeeId }, w.first.id);
    expect((await w.payment()).status).toBe("RETURNED");
  }, 120_000);

  it("leaves nothing in the batch for Mark paid to release, so the list offers it no longer", async () => {
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    const [batch] = await listBatches(w.releaser, w.run.id);
    expect(batch.status).toBe("FAILED");
    expect((batch as unknown as { transactions: unknown[] }).transactions).toEqual([]);
  }, 120_000);

  it("is recorded against the payment, keeping what was sent and its first reference, and posts nothing to the ledger", async () => {
    const w = await paidInFull();
    const before = await w.payment();
    const journals = () => db.journalEntry.count({ where: { organizationId: w.t.org.id } });
    const posted = await journals();
    await giveBack(w.other, w.first.id);
    const after = await w.payment();
    expect(after.status).toBe("RETURNED");
    expect(after.bankReference).toBe(before.bankReference);
    expect([after.accountNumber, String(after.amount)]).toEqual([before.accountNumber, String(before.amount)]);
    const event = await db.paymentOutcomeEvent.findFirstOrThrow({ where: { transactionId: w.first.id, outcome: "RETURNED" } });
    expect(event).toMatchObject({ source: "MANUAL", evidence: RETURN.evidence, byUserId: w.other.userId });
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: w.batch.id } })).status).toBe("FAILED");
    expect(await journals()).toBe(posted);
  }, 120_000);

  it("leaves the salary owed: the payroll cannot be tied out until it is paid again", async () => {
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    await expect(recordTieOut(w.other, w.run.id)).rejects.toThrow(/not marked paid/i);
    // the payment reads as failed, so a period close would leave this payroll unarchived, and the bank file does not list it again
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("FAILED");
    expect((await paymentFilePreview(w.releaser, w.run.id)).notListed).toMatchObject({ returned: 1 });
  }, 120_000);

  it("needs a bank reference of its own, and someone other than the person who released the batch", async () => {
    const w = await paidInFull();
    await expect(giveBack(w.other, w.first.id, { ...RETURN, evidence: "" })).rejects.toThrow(/reference/i);
    await expect(giveBack(w.other, w.first.id, { ...RETURN, evidence: w.second.bankReference ?? "" })).rejects.toThrow(/already used/i);
    await expect(giveBack(w.releaser, w.first.id)).rejects.toThrow(/released this batch/i);
    expect((await w.payment()).status).toBe("PAID");
  }, 120_000);

  it("can be recorded only for a paid payment, and only once", async () => {
    const waiting = await world();
    await released(waiting);
    const [pending] = await txns(waiting);
    await expect(giveBack(waiting.other, pending.id)).rejects.toThrow(/cannot be given the outcome/i);
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    await expect(giveBack(w.other, w.first.id, { ...RETURN, evidence: "RTN-2026-0002" })).rejects.toThrow(/cannot be given the outcome/i);
  }, 120_000);

  it("is paid again only to corrected, approved details, and not by the person who recorded the return", async () => {
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    await expect(retryPayment(w.payer, w.first.id)).rejects.toThrow(/corrected bank details/i);
    await w.correct();
    await expect(retryPayment(w.other, w.first.id)).rejects.toThrow(/recorded the return/i);
    const again = await retryPayment(w.payer, w.first.id);
    expect(again).toMatchObject({ retryOfId: w.first.id, accountNumber: CORRECTED.accountNumber });
    expect((await w.payment()).status).toBe("RETURNED");
    await markBatchPaid(w.releaser, again.batchId);
    await recordTieOut(w.other, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("can be recorded after the payroll was tied out, without moving the payroll back a step", async () => {
    const w = await paidInFull();
    await recordTieOut(w.other, w.run.id);
    await giveBack(w.other, w.first.id);
    expect((await w.payment()).status).toBe("RETURNED");
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("is refused once a period close has archived the payroll", async () => {
    const w = await paidInFull();
    await recordTieOut(w.other, w.run.id);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "ARCHIVED", archivedAt: new Date(), archivedBy: "Close", archivedByUserId: w.other.userId, archivedPeriodId: "closed-period" } });
    await expect(giveBack(w.other, w.first.id)).rejects.toThrow(/archived/i);
    expect((await w.payment()).status).toBe("PAID");
  }, 120_000);

  it("can be settled by cheque or cash, asked by one person and approved by another", async () => {
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    const asked = await requestPaidOutsideBank(w.payer, w.first.id, { reference: "CHQ-77", reason: "Paid by cheque after the bank sent it back" });
    await approvePaidOutsideBank(w.other, asked.id);
    expect((await w.payment()).status).toBe("PAID");
    await recordTieOut(w.other, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("lets a person who has left since have their bank details corrected, and be paid again", async () => {
    const w = await paidInFull();
    await giveBack(w.other, w.first.id);
    await db.employee.update({ where: { id: w.employee.id }, data: { status: "RESIGNED" } });
    const staff = w.t.ctx("HR_ADMIN", null, 2);
    await db.user.create({ data: { id: staff.userId, organizationId: staff.orgId, email: staff.email, name: staff.name, passwordHash: "not-a-password", role: staff.role } });
    await w.correct(staff);
    expect(await retryPayment(w.payer, w.first.id)).toMatchObject({ accountNumber: CORRECTED.accountNumber });
  }, 120_000);
});
