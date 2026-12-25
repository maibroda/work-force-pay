import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { approveRun, lockRun, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { listRunStatusEvents } from "@/server/services/run-status";
import { milestonesFor } from "@/server/services/payroll-calendar";
import { paymentStateOfRun, recordTieOut, tieOutFigures } from "@/server/services/payroll-tie-out";
import { recordPaymentOutcome, retryPayment } from "@/server/services/payment-integrity";
import { isolatedOrg } from "../helpers";

/**
 * Payroll governance step 2 (docs/plans/payroll-governance-plan.md): the three-way tie-out and the payment state. A locked payroll is tied out when the payslips' net pay,
 * the net salaries payable posted to the ledger and the bank payments are equal to the kobo; only then does it become Reconciled. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** Two people on two banks, so there are two payment batches; locked, posted to the ledger, batches generated. */
async function world(opts: { batches?: boolean; banks?: string[] } = {}) {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const releaser = t.ctx("FINANCE", null, 3);
  const tier = t.ctx("FINANCE", null, 4);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test" } });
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
  const batches = opts.batches === false ? [] : await createPaymentBatches(releaser, run.id);
  const status = async () => (await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status;
  return { t, prep, approver, locker, releaser, tier, run, batches, status };
}

describe("the three figures of a locked payroll", () => {
  it("are read from the payslips, the ledger journal and the payment batches, to the kobo", async () => {
    const w = await world();
    const f = await tieOutFigures(w.t.org.id, w.run.id);
    expect(f.payslips).toBe(20000000); // 100,000.55 + 99,999.45 = 200,000.00 in kobo
    expect(f.ledger).toBe(20000000);
    expect(f.bank).toBe(20000000);
    expect(f.result.agrees).toBe(true);
  }, 120_000);

  it("show the bank as missing (not zero) when no payment batch has been made", async () => {
    const w = await world({ batches: false });
    const f = await tieOutFigures(w.t.org.id, w.run.id);
    expect(f.bank).toBeNull();
    expect(f.result.agrees).toBe(false);
    expect(f.result.missing).toEqual(["bank"]);
  }, 120_000);

  it("never read another company's payroll", async () => {
    const w = await world();
    const other = await isolatedOrg();
    await expect(tieOutFigures(other.org.id, w.run.id)).rejects.toThrow(/not found/i);
  }, 120_000);
});

describe("tying out a payroll", () => {
  it("makes it Reconciled when the three agree, and records who, when and the three figures", async () => {
    const w = await world();
    for (const b of w.batches) await markBatchPaid(w.releaser, b.id);
    await recordTieOut(w.tier, w.run.id);
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect(run.status).toBe("RECONCILED");
    expect(run.tieOutByUserId).toBe(w.tier.userId);
    expect(run.tieOutBy).toBe(w.tier.name);
    expect(run.tieOutAt).toBeInstanceOf(Date);
    expect([run.tieOutPayslipTotal?.toFixed(2), run.tieOutLedgerTotal?.toFixed(2), run.tieOutBankTotal?.toFixed(2)]).toEqual(["200000.00", "200000.00", "200000.00"]);
    const events = await listRunStatusEvents(w.locker, w.run.id);
    expect(events.at(-1)).toMatchObject({ fromStatus: "PAID", toStatus: "RECONCILED", byUserId: w.tier.userId });
    const audit = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_TIED_OUT" } });
    expect(audit).not.toBeNull();
  }, 120_000);

  it("works the same after the payment has been made (Paid to Reconciled)", async () => {
    const w = await world();
    for (const b of w.batches) await markBatchPaid(w.releaser, b.id);
    expect(await w.status()).toBe("PAID");
    await recordTieOut(w.tier, w.run.id);
    expect(await w.status()).toBe("RECONCILED");
    expect((await listRunStatusEvents(w.locker, w.run.id)).at(-1)).toMatchObject({ fromStatus: "PAID", toStatus: "RECONCILED" });
  }, 120_000);

  it("refuses, and records the attempt with the three figures, when the bank is one kobo out; the payroll stays as it was", async () => {
    const w = await world();
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: w.batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: 0.01 } } });
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/payslips and bank/i);
    expect(await w.status()).toBe("LOCKED");
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect([run.tieOutAt, run.tieOutBy, run.tieOutPayslipTotal]).toEqual([null, null, null]);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_TIEOUT_DIFFERENCE" } });
    expect(JSON.stringify(audit.newValue)).toContain("20000001"); // the bank figure, in kobo
  }, 120_000);

  it("refuses when the payslips no longer match the ledger", async () => {
    const w = await world();
    const rec = await db.payrollRecord.findFirstOrThrow({ where: { runId: w.run.id } });
    await db.payrollRecord.update({ where: { id: rec.id }, data: { netPay: { increment: 0.01 } } });
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/payslips and ledger/i);
    expect(await w.status()).toBe("LOCKED");
  }, 120_000);

  it("refuses while no payment batch has been made, saying so", async () => {
    const w = await world({ batches: false });
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/payment batches/i);
    expect(await w.status()).toBe("LOCKED");
  }, 120_000);

  it("refuses a payroll that is not yet posted", async () => {
    const t = await isolatedOrg();
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-08", year: 2026, month: 8, startDate: day("2026-08-01"), endDate: day("2026-08-31") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, taxRuleVersion: "test" } });
    await expect(recordTieOut(t.ctx("FINANCE", null, 1), run.id)).rejects.toThrow(/posted|locked/i);
  }, 120_000);

  it("is refused to people without the payments permission, and to another company", async () => {
    const w = await world();
    await expect(recordTieOut(w.t.ctx("HR_ADMIN", null, 7), w.run.id)).rejects.toThrow();
    await expect(recordTieOut(w.t.ctx("AUDITOR", null, 8), w.run.id)).rejects.toThrow();
    const other = await isolatedOrg();
    await expect(recordTieOut(other.ctx("FINANCE", null, 1), w.run.id)).rejects.toThrow(/not found/i);
    expect(await w.status()).toBe("LOCKED");
  }, 120_000);

  it("cannot be done twice", async () => {
    const w = await world();
    for (const b of w.batches) await markBatchPaid(w.releaser, b.id);
    await recordTieOut(w.tier, w.run.id);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/already/i);
  }, 120_000);
});

/** A payroll Reconciled before it was paid: not possible now, but payrolls tied out before 2026-12-24 can be like this, so it is built directly. */
const reconciledUnpaid = (runId: string) => db.payrollRun.update({ where: { id: runId }, data: { status: "RECONCILED" } });

describe("paying a payroll that is already Reconciled", () => {
  it("leaves it Reconciled (the payment state moves, the payroll's status does not go back to Paid)", async () => {
    const w = await world();
    await reconciledUnpaid(w.run.id);
    for (const b of w.batches) await markBatchPaid(w.releaser, b.id);
    expect(await w.status()).toBe("RECONCILED");
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PAID");
    const events = await listRunStatusEvents(w.locker, w.run.id);
    expect(events.map((e) => e.toStatus).filter((s) => s === "PAID")).toEqual([]); // no step back
    // the period still moves to Paid, as it always did when the last batch is paid
    const period = await db.payrollPeriod.findUniqueOrThrow({ where: { id: w.run.periodId } });
    expect(period.status).toBe("PAID");
  }, 120_000);

  it("still counts as paid on the payroll calendar, and as not paid when it is not", async () => {
    const w = await world();
    const entry = { inputCutoff: "2026-07-20", draftDue: "2026-07-25", approvalDue: "2026-07-27", payDate: "2026-07-28", remittanceDue: "2026-08-10" };
    const payDone = async () => (await milestonesFor(w.t.org.id, w.run.periodId, entry, "2026-07-29")).find((m) => m.key === "payDate")!.done;
    await reconciledUnpaid(w.run.id);
    expect(await payDone()).toBe(false); // reconciled, but nothing paid yet
    for (const b of w.batches) await markBatchPaid(w.releaser, b.id);
    expect(await payDone()).toBe(true); // reconciled and paid
  }, 120_000);
});

describe("the payment state of a payroll", () => {
  it("moves from Not yet paid to Payment file sent, Partly paid and Paid as the batches do", async () => {
    const w = await world();
    expect(w.batches).toHaveLength(2);
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("UNPAID");
    await db.paymentFileExport.create({ data: { organizationId: w.t.org.id, runId: w.run.id, fileName: "test.csv", rowCount: 2, totalAmount: 200000, excluded: [], checksum: "0".repeat(64), createdBy: w.releaser.name, createdByUserId: w.releaser.userId } });
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PROCESSING");
    await markBatchPaid(w.releaser, w.batches[0].id);
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PARTIALLY_PAID");
    await markBatchPaid(w.releaser, w.batches[1].id);
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PAID");
  }, 120_000);

  it("shows Failed when a batch has failed", async () => {
    const w = await world();
    await db.paymentBatch.update({ where: { id: w.batches[0].id }, data: { status: "FAILED" } });
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("FAILED");
  }, 120_000);

  it("is read only for this company's payroll", async () => {
    const w = await world();
    const other = await isolatedOrg();
    await expect(paymentStateOfRun(other.org.id, w.run.id)).rejects.toThrow(/not found/i);
  }, 120_000);
});

// The founder's decision of 2026-12-24 (docs/plans/tie-out-needs-payment.md, choice A): a payroll is not Reconciled while any of its payments is not marked paid.
describe("a tie-out waits until the payroll is marked paid", () => {
  const untouched = async (w: Awaited<ReturnType<typeof world>>) => {
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect([run.tieOutAt, run.tieOutBy, run.tieOutBankTotal]).toEqual([null, null, null]);
  };

  it("is refused while no payment batch has been marked paid", async () => {
    const w = await world();
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/2 payments of this payroll are not marked paid/i);
    expect(await w.status()).toBe("LOCKED");
    await untouched(w);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_TIEOUT_DIFFERENCE" } });
    expect(audit.reason).toMatch(/not marked paid/i);
  }, 120_000);

  it("is refused while one of the two batches is still unpaid", async () => {
    const w = await world();
    await markBatchPaid(w.releaser, w.batches[0].id);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/marked paid/i);
    expect(await w.status()).toBe("LOCKED");
    await untouched(w);
  }, 120_000);

  it("is not trapped by a failed payment that was tried again and then paid", async () => {
    const w = await world({ banks: ["GTBank", "GTBank"] }); // one batch of two, so the old batch keeps a payment that still stands
    const [first] = await db.paymentTransaction.findMany({ where: { batchId: w.batches[0].id }, orderBy: { amount: "desc" } });
    await recordPaymentOutcome(w.tier, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, w.batches[0].id);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/1 payment of this payroll is not marked paid/i);
    const retry = await retryPayment(w.tier, first.id);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/not marked paid/i);
    await markBatchPaid(w.releaser, retry.batchId);
    expect(await w.status()).toBe("PAID");
    await recordTieOut(w.tier, w.run.id);
    expect(await w.status()).toBe("RECONCILED");
  }, 120_000);

  it("is refused while a payment the bank rejected stands, although its batch was released", async () => {
    const w = await world();
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: w.batches[0].id } });
    await recordPaymentOutcome(w.tier, txn.id, "REJECTED", { reason: "Bank refused: account name does not match" });
    for (const b of w.batches.slice(1)) await markBatchPaid(w.releaser, b.id);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/1 payment of this payroll is not marked paid/i);
    expect(await w.status()).toBe("LOCKED");
    await untouched(w);
  }, 120_000);

  it("does not apply to a demo company, which can never mark a batch paid", async () => {
    const w = await world();
    await db.organization.update({ where: { id: w.t.org.id }, data: { isDemo: true } });
    await expect(markBatchPaid(w.releaser, w.batches[0].id)).rejects.toThrow(/demo company/i);
    await recordTieOut(w.tier, w.run.id);
    expect(await w.status()).toBe("RECONCILED");
  }, 120_000);
});

// docs/plans/payment-state-after-retry.md: the batch that held a failed payment keeps the status Failed after the payment is tried again.
describe("the payment state after a failed payment is tried again", () => {
  /** One batch of two: one payment fails and the rest of the batch is released. */
  async function oneFailed() {
    const w = await world({ banks: ["GTBank", "GTBank"] });
    const [first] = await db.paymentTransaction.findMany({ where: { batchId: w.batches[0].id }, orderBy: { amount: "desc" } });
    await recordPaymentOutcome(w.tier, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await markBatchPaid(w.releaser, w.batches[0].id);
    return { ...w, failed: first };
  }
  /** The failed payment is tried again, in a batch of its own, and that one is paid. */
  async function retriedAndPaid() {
    const w = await oneFailed();
    const retry = await retryPayment(w.tier, w.failed.id);
    await markBatchPaid(w.releaser, retry.batchId);
    return w;
  }

  it("still reads Failed while the failed payment has not been tried again", async () => {
    const w = await oneFailed();
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("FAILED");
  }, 120_000);

  it("reads Partly paid between trying again and the new payment being paid", async () => {
    const w = await oneFailed();
    await retryPayment(w.tier, w.failed.id);
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PARTIALLY_PAID");
  }, 120_000);

  it("still reads Failed while another failed payment of the same batch has not been tried again", async () => {
    const w = await world({ banks: ["GTBank", "GTBank"] });
    const both = await db.paymentTransaction.findMany({ where: { batchId: w.batches[0].id } });
    for (const t of both) await recordPaymentOutcome(w.tier, t.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    const retry = await retryPayment(w.tier, both[0].id);
    await markBatchPaid(w.releaser, retry.batchId);
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("FAILED");
  }, 120_000);

  it("reads Paid once the new payment is paid", async () => {
    const w = await retriedAndPaid();
    expect(await w.status()).toBe("PAID"); // the payroll itself already knows
    expect(await paymentStateOfRun(w.t.org.id, w.run.id)).toBe("PAID");
  }, 120_000);

  it("counts as paid on the payroll calendar once it is tied out", async () => {
    const w = await retriedAndPaid();
    await recordTieOut(w.tier, w.run.id);
    const entry = { inputCutoff: "2026-07-20", draftDue: "2026-07-25", approvalDue: "2026-07-27", payDate: "2026-07-28", remittanceDue: "2026-08-10" };
    const pay = (await milestonesFor(w.t.org.id, w.run.periodId, entry, "2026-07-29")).find((m) => m.key === "payDate")!;
    expect(pay.done).toBe(true);
  }, 120_000);
});
