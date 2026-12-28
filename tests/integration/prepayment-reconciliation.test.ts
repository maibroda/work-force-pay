import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));
// for the screen action only: the signed-in person, without the session plumbing (as in action-problems.test.ts)
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
const sess = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), requireAction: async () => sess.ctx, requirePage: async () => sess.ctx }));
// for the one screen rendered here
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/payments/transactions", useSearchParams: () => new URLSearchParams() }));

import { renderToStaticMarkup } from "react-dom/server";
import TransactionsPage from "@/app/(app)/payments/transactions/page";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { approveRun, lockRun, reviewRun, submitForApproval } from "@/server/services/payroll";
import { createEmployee } from "@/server/services/employees";
import { createPaymentBatches, markBatchPaid, reconcileBatch } from "@/server/services/payments";
import { paymentConfirmOptions, recordPaymentOutcome, retryPayment } from "@/server/services/payment-integrity";
import { certifyPrePayment, recordTieOut } from "@/server/services/payroll-tie-out";
import { approvePaidOutsideBankAction, confirmPaymentAction, declinePaidOutsideBankAction, requestPaidOutsideBankAction } from "@/app/actions/payroll";
import { approvePaidOutsideBank, declinePaidOutsideBank, paidOutsideBankOptions, requestPaidOutsideBank } from "@/server/services/paid-outside-bank";
import { payAgainOptions } from "@/server/services/payment-integrity";
import { paymentFilePreview } from "@/server/services/payment-file";
import { approveWaiver, requestWaiver } from "@/server/services/reconciliation-waiver";
import { raiseFinding } from "@/server/services/reconciliation-findings";
import { waitingOnMe } from "@/server/services/waiting-on-me";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll controls P6 (docs/plans/payroll-two-stage-reconciliation-p6.md): two stages of reconciliation.
 *   Stage 1, BEFORE payment: payslips, ledger and the payments (and the bank file, where the company pays by file) agree line by line; certified by someone who did not prepare,
 *   submit or approve; the release of a batch is refused until it is certified.
 *   Stage 2, AFTER payment: payslips and ledger agree with the payments that are PROVED paid; certified by someone who did not release; only this makes the payroll Reconciled.
 * A waiver is neither stage. Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const WHY = "The bank returned a salary; it will be re-paid and matched next week.";

async function person(orgId: string, role: Ctx["role"], label: string) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@prepay.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null } as Ctx;
}

/**
 * Payroll controls ON. Two people on two banks, N200,000.00 net, calculated by `prep`, reviewed, submitted, approved by someone else, locked, and (unless told otherwise) with its
 * payment batches made. Nothing is certified or released yet.
 */
async function world(opts: { controls?: boolean; batches?: boolean; fingerprint?: boolean } = {}) {
  const t = await isolatedOrg();
  if (opts.controls !== false) await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = await person(t.org.id, "PAYROLL_ADMIN", "prep");
  const reviewer = await person(t.org.id, "FINANCE", "reviewer");
  const approver = await person(t.org.id, "FINANCE", "approver");
  const locker = await person(t.org.id, "COMPANY_ADMIN", "locker");
  const maker = await person(t.org.id, "FINANCE", "batchmaker");
  const certifier = await person(t.org.id, "FINANCE", "certifier");
  const releaser = await person(t.org.id, "FINANCE", "releaser");
  const post = await person(t.org.id, "FINANCE", "post");
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test" } });
  const banks = ["GTBank", "Access Bank"];
  const nets = [100000.55, 99999.45];
  const records = [];
  for (let i = 0; i < 2; i++) {
    const e = await createEmployee(hr, { firstName: "Staff", lastName: `No${i + 1}`, employmentDate: "2025-01-01", categoryId: t.guardId });
    records.push(
      await db.payrollRecord.create({
        data: {
          organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `Staff No${i + 1}`, categoryName: "Security Guard",
          bankName: banks[i], accountNumber: `01234567${i}9`, accountName: `STAFF NO${i + 1}`,
          basisDays: 30, daysWorked: 30, monthlyGross: nets[i], earnedGross: nets[i], totalEarnings: nets[i], pensionBase: 0, employeePension: 0, employerPension: 0,
          taxableIncome: nets[i], paye: 0, totalDeductions: 0, netPay: nets[i], employerCost: 120000, taxRuleVersion: "test", lines: [{ type: "EARNING", code: "BASIC", name: "Basic", amount: nets[i] }], locations: [],
        },
      }),
    );
  }
  if (opts.controls !== false) await reviewRun(reviewer, run.id);
  await submitForApproval(prep, run.id);
  await approveRun(approver, run.id);
  if (opts.fingerprint === false) await db.payrollRun.update({ where: { id: run.id }, data: { approvedFingerprint: null, approvedCount: null, approvedNet: null, approvedFingerprintAt: null } });
  await lockRun(locker, run.id);
  const batches = opts.batches === false ? [] : await createPaymentBatches(maker, run.id);
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action, entityId: run.id }, orderBy: { createdAt: "asc" } });
  const txns = () => db.paymentTransaction.findMany({ where: { batch: { runId: run.id } }, orderBy: { amount: "asc" } });
  /** A bank statement for one batch: every payment not since tried again (a replaced one did not arrive), matched on account and amount, with the bank's own reference, paid. */
  const statement = async (batchId: string, tag = "REF") => {
    const list = await db.paymentTransaction.findMany({ where: { batchId, retries: { none: {} } } });
    return ["account_number,amount,reference,status", ...list.map((x, n) => `${x.accountNumber},${x.amount.toFixed(2)},${tag}-${batchId.slice(-4)}-${n},PAID`)].join("\n");
  };
  const releaseAll = async () => {
    for (const b of await db.paymentBatch.findMany({ where: { runId: run.id } })) {
      if (await db.paymentTransaction.count({ where: { batchId: b.id, status: "PENDING" } })) await markBatchPaid(releaser, b.id);
    }
  };
  /** The bank pays N`naira` more than the payslips, in a way a bank file can: one payment and its batch total, together (a real difference a waiver can be asked for). */
  const bankOut = async (naira: number) => {
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: naira } } });
    await db.paymentBatch.update({ where: { id: batches[0].id }, data: { totalAmount: { increment: naira } } });
  };
  const evidenceAll = async () => {
    for (const b of await db.paymentBatch.findMany({ where: { runId: run.id } })) await reconcileBatch(post, b.id, await statement(b.id));
  };
  return { t, prep, reviewer, approver, locker, maker, certifier, releaser, post, period, run, records, batches, row, audit, txns, statement, releaseAll, evidenceAll, bankOut };
}
type W = Awaited<ReturnType<typeof world>>;

describe("stage 1: reconciled before payment", () => {
  it("is certified when the payslips, the ledger and the payments agree, line by line; it records who and when, and the payroll's status does not change", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    const r = await w.row();
    expect(r).toMatchObject({ prePaymentReconciledBy: w.certifier.name, prePaymentReconciledByUserId: w.certifier.userId, status: "LOCKED" });
    expect(r.prePaymentReconciledAt).toBeInstanceOf(Date);
    const [a] = await w.audit("PAYROLL_PREPAYMENT_CERTIFIED");
    expect(a.userId).toBe(w.certifier.userId);
    expect(a.newValue).toMatchObject({ payslips: "200000.00", ledger: "200000.00", payments: "200000.00", lines: 2 });
    expect(JSON.stringify(a.newValue)).not.toMatch(/Staff No|0123456/);
  }, 120_000);

  it("is refused to the person who prepared, submitted or approved the payroll, and open to a reviewer or anyone else with the right", async () => {
    const w = await world();
    const asPrep = { ...w.certifier, userId: w.prep.userId };
    const asApprover = { ...w.certifier, userId: w.approver.userId };
    await expect(certifyPrePayment(asPrep, w.run.id)).rejects.toThrow(/prepared this payroll/i);
    await expect(certifyPrePayment(asApprover, w.run.id)).rejects.toThrow(/approved this payroll/i);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { submittedByUserId: w.certifier.userId } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/submitted this payroll/i);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { submittedByUserId: w.prep.userId } });
    await certifyPrePayment(w.reviewer, w.run.id); // the reviewer is not excluded by the rule
    expect((await w.row()).prePaymentReconciledByUserId).toBe(w.reviewer.userId);
  }, 120_000);

  it("needs the reconcile right: not the payroll officer, not the HR administrator, not platform staff", async () => {
    const w = await world();
    for (const role of ["PAYROLL_ADMIN", "HR_ADMIN", "SUPER_ADMIN", "AUDITOR"] as const) await expect(certifyPrePayment(w.t.ctx(role, null, 7), w.run.id)).rejects.toThrow(/permission/i);
    expect((await w.row()).prePaymentReconciledAt).toBeNull();
  }, 120_000);

  it("is refused when there are no payment batches yet, when it is already certified, and once money has been released", async () => {
    const none = await world({ batches: false });
    await expect(certifyPrePayment(none.certifier, none.run.id)).rejects.toThrow(/no payment batches/i);
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/already been certified/i);
    const rel = await world();
    await certifyPrePayment(rel.certifier, rel.run.id);
    await rel.releaseAll();
    await db.payrollRun.update({ where: { id: rel.run.id }, data: { prePaymentReconciledBy: null, prePaymentReconciledByUserId: null, prePaymentReconciledAt: null } });
    await expect(certifyPrePayment(rel.certifier, rel.run.id)).rejects.toThrow(/locked|already been released/i);
  }, 240_000);

  it("is refused when the payroll is no longer what was approved", async () => {
    const w = await world();
    await db.payrollRecord.update({ where: { id: w.records[0].id }, data: { accountNumber: "0999999999" } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/not what was approved/i);
    expect((await w.row()).prePaymentReconciledAt).toBeNull();
  }, 120_000);

  it("is refused with an open critical finding and with an open payment hold", async () => {
    const w = await world();
    const f = await db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: w.run.id, category: "SUSPECTED_FRAUD", description: "Test finding", status: "OPEN", raisedBy: "x", raisedByUserId: "x" } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/open critical finding/i);
    await db.reconciliationFinding.update({ where: { id: f.id }, data: { status: "RESOLVED", resolvedBy: "y", resolvedByUserId: "y", resolvedAt: new Date(), resolution: "Resolved for the test" } });
    await db.paymentException.create({ data: { organizationId: w.t.org.id, runId: w.run.id, key: "TEST:1", category: "SHARED_ACCOUNT", severity: "CRITICAL", detail: {}, raisedBy: "x", raisedByUserId: "x" } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/payment hold/i);
  }, 120_000);

  it("compares line by line: two payments swapped, with the same total, are refused and named", async () => {
    const w = await world();
    const [low, high] = await w.txns();
    await db.paymentTransaction.update({ where: { id: low.id }, data: { amount: high.amount } });
    await db.paymentTransaction.update({ where: { id: high.id }, data: { amount: low.amount } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/2 lines differ/i);
    expect((await w.audit("PAYROLL_PREPAYMENT_DIFFERENCE")).length).toBe(1);
    expect((await w.row()).prePaymentReconciledAt).toBeNull();
  }, 120_000);

  it("checks the bank payment file where the company pays by file: it must match, and must exist", async () => {
    const w = await world();
    // another payroll of this company already went by file, so this one needs one
    const other = await db.payrollPeriod.create({ data: { organizationId: w.t.org.id, name: "2026-06", year: 2026, month: 6, startDate: day("2026-06-01"), endDate: day("2026-06-30") } });
    const old = await db.payrollRun.create({ data: { organizationId: w.t.org.id, periodId: other.id, runNumber: 1, status: "PAID", taxRuleVersion: "test" } });
    await db.paymentFileExport.create({ data: { organizationId: w.t.org.id, runId: old.id, fileName: "june.xlsx", rowCount: 2, totalAmount: 200000, excluded: [], checksum: "x", createdBy: "x", createdByUserId: "x" } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/No bank payment file/);
    await db.paymentFileExport.create({ data: { organizationId: w.t.org.id, runId: w.run.id, fileName: "july.xlsx", rowCount: 2, totalAmount: 199999.99, excluded: [], checksum: "y", createdBy: "x", createdByUserId: "x" } });
    await expect(certifyPrePayment(w.certifier, w.run.id)).rejects.toThrow(/does not match the payments/);
    // a payment file record is append-only; the LATEST file made for the payroll is the one that counts
    await new Promise((r) => setTimeout(r, 20));
    await db.paymentFileExport.create({ data: { organizationId: w.t.org.id, runId: w.run.id, fileName: "july-again.xlsx", rowCount: 2, totalAmount: 200000, excluded: [], checksum: "z", createdBy: "x", createdByUserId: "x" } });
    await certifyPrePayment(w.certifier, w.run.id);
    expect((await w.row()).prePaymentReconciledAt).toBeInstanceOf(Date);
  }, 120_000);

  it("lets the company's only payroll user certify when there is nobody else, and records that", async () => {
    const w = await world();
    await db.user.updateMany({ where: { organizationId: w.t.org.id, id: { not: w.approver.userId } }, data: { active: false } });
    await certifyPrePayment(w.approver, w.run.id); // the approver, and the only active payroll user
    const [a] = await w.audit("PAYROLL_PREPAYMENT_CERTIFIED");
    expect(a.newValue).toMatchObject({ soleUser: true });
  }, 120_000);

  it("is private to the company", async () => {
    const w = await world();
    const o = await isolatedOrg();
    await expect(certifyPrePayment(o.ctx("FINANCE", null, 9), w.run.id)).rejects.toThrow(/not found/i);
  }, 120_000);

  it("does not apply where payroll controls are off, nor to a payroll approved before the new rules (no fingerprint)", async () => {
    const off = await world({ controls: false });
    await expect(certifyPrePayment(off.certifier, off.run.id)).rejects.toThrow(/two-stage|does not apply|before payment applies/i);
    await markBatchPaid(off.releaser, off.batches[0].id); // released with no certificate, as before
    const old = await world({ fingerprint: false });
    await expect(certifyPrePayment(old.certifier, old.run.id)).rejects.toThrow(/two-stage|does not apply|before payment applies/i);
    await markBatchPaid(old.releaser, old.batches[0].id);
  }, 240_000);
});

describe("the release of a batch waits for stage 1", () => {
  it("is refused until the payroll is certified, with a plain reason, and allowed afterwards", async () => {
    const w = await world();
    await expect(markBatchPaid(w.releaser, w.batches[0].id)).rejects.toThrow(/reconciled before payment/i);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: w.batches[0].id } })).status).toBe("PENDING");
    await certifyPrePayment(w.certifier, w.run.id);
    await markBatchPaid(w.releaser, w.batches[0].id);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: w.batches[0].id } })).status).toBe("PAID");
  }, 120_000);

  it("is not given by a waiver: a waiver neither certifies the payroll before payment nor makes it Reconciled", async () => {
    const w = await world();
    const requester = await person(w.t.org.id, "FINANCE", "requester");
    const waiverApprover = await person(w.t.org.id, "COMPANY_ADMIN", "waiverapprover");
    await w.bankOut(250); // a real difference, so that a waiver can be asked for
    await requestWaiver(requester, w.run.id, { reason: WHY, investigation: "", items: [{ category: "RETURNED_PAYMENT", amount: "250.00", note: "Returned: account closed" }] });
    const live = await db.reconciliationWaiver.findFirstOrThrow({ where: { runId: w.run.id, live: true } });
    await approveWaiver(waiverApprover, live.id, "Agreed.");
    expect((await db.reconciliationWaiver.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("APPROVED");
    const r = await w.row();
    expect(r.prePaymentReconciledAt).toBeNull();
    expect(r.status).toBe("LOCKED");
    await expect(markBatchPaid(w.releaser, w.batches[0].id)).rejects.toThrow(/reconciled before payment/i);
  }, 120_000);
});

describe("an open critical finding stops payments being made or released", () => {
  it("is refused when making batches and when releasing, in every company", async () => {
    const w = await world({ batches: false, controls: false });
    const f = await db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: w.run.id, category: "DUPLICATE_PAYMENT", description: "Test finding", status: "OPEN", raisedBy: "x", raisedByUserId: "x" } });
    await expect(createPaymentBatches(w.maker, w.run.id)).rejects.toThrow(/open critical finding/i);
    await db.reconciliationFinding.update({ where: { id: f.id }, data: { status: "RESOLVED", resolvedBy: "y", resolvedByUserId: "y", resolvedAt: new Date(), resolution: "Resolved for the test" } });
    const [b] = await createPaymentBatches(w.maker, w.run.id);
    await db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: w.run.id, category: "SUSPECTED_FRAUD", description: "Another", status: "OPEN", raisedBy: "x", raisedByUserId: "x" } });
    await expect(markBatchPaid(w.releaser, b.id)).rejects.toThrow(/open critical finding/i);
  }, 120_000);
});

describe("stage 2: reconciled after payment", () => {
  async function released(w: W) {
    await certifyPrePayment(w.certifier, w.run.id);
    await w.releaseAll();
  }

  it("is refused while payments are only 'marked paid with the batch': that is not bank evidence", async () => {
    const w = await world();
    await released(w);
    expect((await w.row()).status).toBe("PAID");
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow(/no bank evidence|evidence/i);
    expect((await w.row()).status).toBe("PAID");
  }, 120_000);

  it("is certified, and makes the payroll Reconciled, once every payment is proved paid by the bank statement; the figure is what the evidence shows", async () => {
    const w = await world();
    await released(w);
    await w.evidenceAll();
    await recordTieOut(w.post, w.run.id);
    const r = await w.row();
    expect(r).toMatchObject({ status: "RECONCILED", tieOutByUserId: w.post.userId });
    expect(Number(r.tieOutBankTotal)).toBe(200000);
    expect((await w.audit("PAYROLL_TIED_OUT")).length).toBe(1);
  }, 240_000);

  it("accepts a manual confirmation that carries the bank's own reference, and refuses one that does not", async () => {
    const w = await world();
    await released(w);
    const list = await w.txns();
    await expect(recordPaymentOutcome(w.post, list[0].id, "PAID", { reason: "Confirmed by phone with the bank" })).rejects.toThrow(/reference/i);
    await recordPaymentOutcome(w.post, list[0].id, "PAID", { reason: "Confirmed by phone with the bank", evidence: "GTB-0001" });
    await recordPaymentOutcome(w.post, list[1].id, "PAID", { reason: "Confirmed by phone with the bank", evidence: "ACC-0002" });
    await recordTieOut(w.post, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 240_000);

  it("is refused to whoever released a payment, and to a payroll that was never certified before payment", async () => {
    const w = await world();
    await released(w);
    await w.evidenceAll();
    await expect(recordTieOut(w.releaser, w.run.id)).rejects.toThrow(/released a payment/i);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { prePaymentReconciledBy: null, prePaymentReconciledByUserId: null, prePaymentReconciledAt: null } });
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow(/before payment/i);
    expect((await w.row()).status).toBe("PAID");
  }, 240_000);

  it("is refused while any payment is outstanding, failed or rejected; a failed payment tried again and proved paid counts once", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    const [first] = await w.txns();
    await recordPaymentOutcome(w.post, first.id, "FAILED", { reason: "Bank returned the transfer: timeout" });
    await w.releaseAll();
    expect((await w.row()).status).toBe("LOCKED"); // not Paid, so it cannot be tied out
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow(/posted payroll|tied out|paid/i);
    const retry = await retryPayment(w.post, first.id);
    await markBatchPaid(w.releaser, retry.batchId);
    expect((await w.row()).status).toBe("PAID");
    await w.evidenceAll();
    await recordTieOut(w.post, w.run.id);
    const r = await w.row();
    expect(r.status).toBe("RECONCILED");
    expect(Number(r.tieOutBankTotal)).toBe(200000); // the failed payment is not counted, its replacement is
  }, 300_000);

  it("is not given by a waiver", async () => {
    const w = await world();
    await released(w);
    await w.bankOut(250);
    const requester = await person(w.t.org.id, "FINANCE", "requester");
    const waiverApprover = await person(w.t.org.id, "COMPANY_ADMIN", "waiverapprover");
    await requestWaiver(requester, w.run.id, { reason: WHY, investigation: "", items: [{ category: "RETURNED_PAYMENT", amount: "250.00", note: "Returned: account closed" }] });
    const live = await db.reconciliationWaiver.findFirstOrThrow({ where: { runId: w.run.id, live: true } });
    await approveWaiver(waiverApprover, live.id, "Agreed.");
    expect((await w.row()).status).toBe("PAID");
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow();
    expect((await w.row()).status).toBe("PAID");
  }, 240_000);

  it("is one tie-out, from the batches, where payroll controls are off: no certificate and no bank evidence, only every batch marked paid", async () => {
    const w = await world({ controls: false });
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow(/not marked paid/i);
    for (const b of await db.paymentBatch.findMany({ where: { runId: w.run.id } })) await markBatchPaid(w.releaser, b.id);
    await recordTieOut(w.post, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);
});

// docs/plans/statement-upload-proof.md: a line with no status ticks a payment but proves nothing, so it must not stop a later statement from saying what happened.
describe("a statement first pasted without a status column", () => {
  /** What the upload screen's example showed: account, amount and reference, with no status. */
  const withoutStatus = async (batchId: string) => {
    const list = await db.paymentTransaction.findMany({ where: { batchId } });
    return ["account_number,amount,reference", ...list.map((x, n) => `${x.accountNumber},${x.amount.toFixed(2)},TRF-${batchId.slice(-4)}-${n}`)].join("\n");
  };
  const released = async (w: W) => {
    await certifyPrePayment(w.certifier, w.run.id);
    await w.releaseAll();
  };

  it("does not stop the same payments being proved paid by a statement with the status, and the payroll reconciled", async () => {
    const w = await world();
    await released(w);
    const batches = await db.paymentBatch.findMany({ where: { runId: w.run.id } });
    for (const b of batches) expect(await reconcileBatch(w.post, b.id, await withoutStatus(b.id))).toMatchObject({ matched: 1, matchedWithoutStatus: 1 });
    await expect(recordTieOut(w.post, w.run.id)).rejects.toThrow(/no bank evidence/i); // a line with no status is not proof

    for (const b of batches) expect((await reconcileBatch(w.post, b.id, await w.statement(b.id))).matched).toBe(1);
    await recordTieOut(w.post, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 240_000);

  it("does not stop a later statement saying that a payment failed", async () => {
    const w = await world({ controls: false });
    const [batch] = w.batches;
    await reconcileBatch(w.post, batch.id, await withoutStatus(batch.id));
    const [t] = await db.paymentTransaction.findMany({ where: { batchId: batch.id } });
    const failed = `account_number,amount,reference,status\n${t.accountNumber},${t.amount.toFixed(2)},RET-1,FAILED`;
    expect((await reconcileBatch(w.post, batch.id, failed)).matched).toBe(1);
    expect((await db.paymentTransaction.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("FAILED");
  }, 120_000);

  it("still does not match again a payment that a statement has already proved", async () => {
    const w = await world();
    await released(w);
    const [batch] = await db.paymentBatch.findMany({ where: { runId: w.run.id } });
    await reconcileBatch(w.post, batch.id, await w.statement(batch.id, "FIRST"));
    expect((await reconcileBatch(w.post, batch.id, await w.statement(batch.id, "SECOND"))).matched).toBe(0);
  }, 120_000);
});

describe("confirming a paid payment with the bank's own reference, from the screen", () => {
  const released = async (w: W) => {
    await certifyPrePayment(w.certifier, w.run.id);
    await w.releaseAll();
  };
  const WHERE = "Seen on the bank's own portal";

  it("proves each payment, so the payroll can be reconciled", async () => {
    const w = await world();
    await released(w);
    sess.ctx = w.post;
    for (const [n, t] of (await w.txns()).entries()) expect(await confirmPaymentAction(t.id, { evidence: `BANK-REF-${n}`, reason: WHERE })).toMatchObject({ ok: true });
    await recordTieOut(w.post, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 240_000);

  it("needs the reference, and is refused to whoever released the payment", async () => {
    const w = await world();
    await released(w);
    const [t] = await w.txns();
    sess.ctx = w.post;
    expect(await confirmPaymentAction(t.id, { evidence: "  ", reason: WHERE })).toMatchObject({ ok: false, error: expect.stringMatching(/reference/i) });
    sess.ctx = w.releaser;
    expect(await confirmPaymentAction(t.id, { evidence: "BANK-REF-1", reason: WHERE })).toMatchObject({ ok: false, error: expect.stringMatching(/released/i) });
    expect((await db.paymentOutcomeEvent.findMany({ where: { transactionId: t.id } })).map((e) => e.source)).toEqual(["BATCH_RELEASE"]);
  }, 120_000);

  it("is offered only for a paid payment not yet proved, where a review is required, and not to whoever released it", async () => {
    const w = await world();
    const ids = (await w.txns()).map((t) => t.id);
    expect(await paymentConfirmOptions(w.post, ids)).toEqual({}); // nothing paid yet
    await released(w);
    expect(await paymentConfirmOptions(w.post, ids)).toEqual(Object.fromEntries(ids.map((id) => [id, { problem: null }])));
    for (const o of Object.values(await paymentConfirmOptions(w.releaser, ids))) expect(o.problem).toMatch(/you released/i);
    await w.evidenceAll();
    expect(await paymentConfirmOptions(w.post, ids)).toEqual({}); // proved

    const off = await world({ controls: false });
    await off.releaseAll();
    expect(await paymentConfirmOptions(off.post, (await off.txns()).map((t) => t.id))).toEqual({});
    expect(await paymentConfirmOptions(off.post, ids)).toEqual({}); // another company's payments
  }, 240_000);
});

// docs/plans/mark-paid-gate.md: a payment may be marked paid only where its batch could be marked paid.
describe("a payment is not marked paid before the payroll is certified", () => {
  const stateOf = async (id: string) => (await db.paymentTransaction.findUniqueOrThrow({ where: { id } })).status;
  const line = (t: { accountNumber: string | null; amount: { toFixed(n: number): string } }) => `account_number,amount,reference,status\n${t.accountNumber},${t.amount.toFixed(2)},STM-1,PAID`;

  it("by hand", async () => {
    const w = await world();
    const [t] = await w.txns();
    await expect(recordPaymentOutcome(w.post, t.id, "PAID", { reason: "Bank says it went", evidence: "REF-1" })).rejects.toThrow(/reconciled before payment/i);
    expect(await stateOf(t.id)).toBe("PENDING");
  }, 120_000);

  it("by marking it failed and then paid late", async () => {
    const w = await world();
    const [t] = await w.txns();
    await recordPaymentOutcome(w.post, t.id, "FAILED", { reason: "Bank returned it" });
    await expect(recordPaymentOutcome(w.post, t.id, "PAID", { reason: "It went through after all" })).rejects.toThrow(/reconciled before payment/i);
    expect(await stateOf(t.id)).toBe("FAILED");
  }, 120_000);

  it("by a bank statement line", async () => {
    const w = await world();
    const [t] = await w.txns();
    await expect(reconcileBatch(w.post, t.batchId, line(t))).rejects.toThrow(/reconciled before payment/i);
    expect(await stateOf(t.id)).toBe("PENDING");
  }, 120_000);

  it("leaves a whole statement unrecorded when one of its lines is refused", async () => {
    const w = await world();
    const [a, b] = await w.txns();
    // the two payments are in different batches; one statement belongs to one batch
    await db.paymentTransaction.update({ where: { id: b.id }, data: { batchId: a.batchId } });
    const csv = `account_number,amount,reference,status\n${a.accountNumber},${a.amount.toFixed(2)},STM-1,FAILED\n${b.accountNumber},${b.amount.toFixed(2)},STM-2,PAID`;
    await expect(reconcileBatch(w.post, a.batchId, csv)).rejects.toThrow(/reconciled before payment/i);
    expect([await stateOf(a.id), await stateOf(b.id)]).toEqual(["PENDING", "PENDING"]);
  }, 120_000);

  it("nor while a critical finding is open", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    await raiseFinding(w.certifier, w.run.id, "SUSPECTED_FRAUD", "A name does not match any employee.", null);
    const [t] = await w.txns();
    await expect(recordPaymentOutcome(w.post, t.id, "PAID", { reason: "Bank says it went", evidence: "REF-1" })).rejects.toThrow(/critical finding/i);
    expect(await stateOf(t.id)).toBe("PENDING");
  }, 120_000);

  it("nor when the payments no longer add up to what was approved", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    const [t] = await w.txns();
    await db.paymentTransaction.update({ where: { id: t.id }, data: { amount: t.amount.plus(1) } });
    await expect(recordPaymentOutcome(w.post, t.id, "PAID", { reason: "Bank says it went", evidence: "REF-1" })).rejects.toThrow(/approv/i);
    expect(await stateOf(t.id)).toBe("PENDING");
  }, 120_000);

  it("and can be, by statement, once it is certified", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    const [t] = await w.txns();
    expect((await reconcileBatch(w.post, t.batchId, line(t))).matched).toBe(1);
    expect(await stateOf(t.id)).toBe("PAID");
  }, 120_000);
});

// docs/plans/demo-single-payment.md: a demo company cannot mark a batch paid, so it cannot record one payment as paid either.
describe("a demo company does not record a single payment as paid", () => {
  const stateOf = async (id: string) => (await db.paymentTransaction.findUniqueOrThrow({ where: { id } })).status;
  const demo = async () => {
    const w = await world({ controls: false });
    const [t] = await w.txns();
    await db.organization.update({ where: { id: t.organizationId }, data: { isDemo: true } });
    return { ...w, t };
  };

  it("by marking it failed and then paid late", async () => {
    const w = await demo();
    await recordPaymentOutcome(w.post, w.t.id, "FAILED", { reason: "Bank returned it" });
    await expect(recordPaymentOutcome(w.post, w.t.id, "PAID", { reason: "It went through after all" })).rejects.toThrow(/demo company/i);
    expect(await stateOf(w.t.id)).toBe("FAILED");
  }, 120_000);

  it("nor a replaced payment reported paid late", async () => {
    const w = await demo();
    await recordPaymentOutcome(w.post, w.t.id, "FAILED", { reason: "Bank returned it" });
    await retryPayment(w.post, w.t.id);
    await expect(recordPaymentOutcome(w.post, w.t.id, "PAID", { reason: "It went through after all" })).rejects.toThrow(/demo company/i);
    expect(await stateOf(w.t.id)).toBe("FAILED");
  }, 120_000);

  it("by a bank statement line", async () => {
    const w = await demo();
    const csv = `account_number,amount,reference,status\n${w.t.accountNumber},${w.t.amount.toFixed(2)},STM-1,PAID`;
    await expect(reconcileBatch(w.post, w.t.batchId, csv)).rejects.toThrow(/demo company/i);
    expect(await stateOf(w.t.id)).toBe("PENDING");
  }, 120_000);
});

// docs/plans/cancel-payment.md, part A: a payment the bank REJECTED, paid by cheque, cash or a separate transfer, is recorded as paid by two people.
describe("a rejected payment paid outside the bank", () => {
  const PROOF = { reference: "CHQ-004512", reason: "Paid by cheque after the bank refused the transfer" };
  /** Certified, one of the two payments rejected by the bank, the other batch released. `maker` asks, `certifier` approves. */
  async function rejected(opts: Parameters<typeof world>[0] = {}) {
    const w = await world(opts);
    if (opts.controls !== false) await certifyPrePayment(w.certifier, w.run.id);
    const [second, first] = await w.txns(); // ordered by amount
    await recordPaymentOutcome(w.post, first.id, "REJECTED", { reason: "Bank refused: account dormant" });
    await w.releaseAll();
    const payment = () => db.paymentTransaction.findUniqueOrThrow({ where: { id: first.id } });
    const requests = () => db.paymentOutsideBankRequest.findMany({ where: { transactionId: first.id }, orderBy: { requestedAt: "asc" } });
    const events = () => db.paymentOutcomeEvent.findMany({ where: { transactionId: first.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const ask = (ctx: Ctx = w.maker, proof = PROOF) => requestPaidOutsideBank(ctx, first.id, proof);
    return { ...w, t1: first, t2: second, payment, requests, events, ask };
  }

  it("is asked for by one person and approved by another: the payment is paid and proved, and the payroll can be tied out", async () => {
    const w = await rejected();
    const r = await w.ask();
    expect((await w.payment()).status).toBe("REJECTED"); // asking changes nothing
    await approvePaidOutsideBank(w.certifier, r.id);
    expect(await w.payment()).toMatchObject({ status: "PAID", bankReference: "CHQ-004512" });
    expect((await w.events()).at(-1)).toMatchObject({ outcome: "PAID", source: "MANUAL", evidence: "CHQ-004512", byUserId: w.certifier.userId });
    expect((await w.requests())[0]).toMatchObject({ status: "APPROVED", decidedByUserId: w.certifier.userId, requestedByUserId: w.maker.userId });
    expect((await w.row()).status).toBe("PAID");
    const other = await db.paymentTransaction.findUniqueOrThrow({ where: { id: w.t2.id } });
    await reconcileBatch(w.post, other.batchId, await w.statement(other.batchId));
    await recordTieOut(w.certifier, w.run.id);
    expect((await w.row()).status).toBe("RECONCILED");
  }, 120_000);

  it("is audited with ids only: never the reference, the reason, a name, an account or an amount", async () => {
    const w = await rejected();
    const r = await w.ask();
    await approvePaidOutsideBank(w.certifier, r.id);
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entityId: w.t1.id, action: { startsWith: "PAYMENT_OUTSIDE_BANK" } }, orderBy: { createdAt: "asc" } });
    expect(log.map((a) => [a.action, a.userId])).toEqual([["PAYMENT_OUTSIDE_BANK_REQUESTED", w.maker.userId], ["PAYMENT_OUTSIDE_BANK_APPROVED", w.certifier.userId]]);
    expect(JSON.stringify(log.map((a) => [a.newValue, a.reason]))).not.toMatch(/CHQ-004512|cheque|Staff No|0123456|100000|99999/i);
  }, 120_000);

  it("needs the payment right to ask and the payroll approval right to approve, and never the same person", async () => {
    const w = await rejected();
    await expect(w.ask(w.t.ctx("HR_ADMIN", null, 7))).rejects.toThrow(/permission/i);
    const r = await w.ask();
    await expect(approvePaidOutsideBank(w.t.ctx("PAYROLL_ADMIN", null, 7), r.id)).rejects.toThrow(/permission/i);
    await expect(approvePaidOutsideBank(w.maker, r.id)).rejects.toThrow(/someone else/i);
    await expect(declinePaidOutsideBank(w.maker, r.id, "Not this one")).rejects.toThrow(/someone else/i);
    expect((await w.payment()).status).toBe("REJECTED");
  }, 120_000);

  it("is not approved by whoever prepared or submitted the payroll, who may still decline it", async () => {
    const w = await rejected();
    const r = await w.ask();
    const waiting = async (who: Ctx) => (await waitingOnMe(who)).find((i) => i.key === "PAID_OUTSIDE_BANK")?.count ?? 0;
    const asPrep = { ...w.certifier, userId: w.prep.userId };
    await expect(approvePaidOutsideBank(asPrep, r.id)).rejects.toThrow(/prepared or submitted/i);
    expect(await waiting(asPrep)).toBe(0);
    expect((await paidOutsideBankOptions(asPrep, [w.t1.id]))[w.t1.id].request).toMatchObject({ canApprove: false, canDecide: true });
    await db.payrollRun.update({ where: { id: w.run.id }, data: { submittedByUserId: w.certifier.userId } });
    await expect(approvePaidOutsideBank(w.certifier, r.id)).rejects.toThrow(/prepared or submitted/i);
    expect(await waiting(w.certifier)).toBe(0);
    expect(await waiting(w.post)).toBe(1); // someone who did neither is still asked
    expect((await paidOutsideBankOptions(w.post, [w.t1.id]))[w.t1.id].request).toMatchObject({ canApprove: true, canDecide: true });
    expect((await w.payment()).status).toBe("REJECTED");
    await declinePaidOutsideBank(w.certifier, r.id, "No cheque stub on file");
    expect((await w.requests())[0].status).toBe("DECLINED");
  }, 120_000);

  it("is never asked for or approved by the person being paid", async () => {
    const w = await rejected();
    const mine = w.t1.employeeId;
    await expect(w.ask({ ...w.maker, employeeId: mine })).rejects.toThrow(/your own pay/i);
    const r = await w.ask();
    await expect(approvePaidOutsideBank({ ...w.certifier, employeeId: mine }, r.id)).rejects.toThrow(/your own pay/i);
    expect((await w.payment()).status).toBe("REJECTED");
  }, 120_000);

  it("is only for a rejected payment that has not been paid again", async () => {
    const w = await world();
    await certifyPrePayment(w.certifier, w.run.id);
    const [a, b] = await w.txns();
    const ask = (id: string) => requestPaidOutsideBank(w.maker, id, PROOF);
    await expect(ask(a.id)).rejects.toThrow(/only a rejected payment/i); // waiting
    await recordPaymentOutcome(w.post, a.id, "FAILED", { reason: "Bank returned the transfer" });
    await expect(ask(a.id)).rejects.toThrow(/only a rejected payment/i);
    await w.releaseAll();
    await expect(ask(b.id)).rejects.toThrow(/only a rejected payment/i); // paid
    await db.paymentTransaction.update({ where: { id: a.id }, data: { status: "REJECTED" } });
    await db.paymentTransaction.create({ data: { organizationId: w.t.org.id, batchId: a.batchId, recordId: a.recordId, employeeId: a.employeeId, amount: a.amount, retryOfId: a.id } });
    await expect(ask(a.id)).rejects.toThrow(/already been paid again/i);
  }, 120_000);

  it("needs a reference and a written reason, and a reference no other payment or request carries", async () => {
    const w = await rejected();
    await expect(w.ask(w.maker, { ...PROOF, reference: "  " })).rejects.toThrow(/reference/i);
    await expect(w.ask(w.maker, { ...PROOF, reason: "ok" })).rejects.toThrow(/why/i);
    await db.paymentTransaction.update({ where: { id: w.t2.id }, data: { bankReference: "CHQ-004512" } });
    await expect(w.ask()).rejects.toThrow(/already used on another payment/i);
    expect(await w.requests()).toHaveLength(0);
  }, 120_000);

  it("waits one at a time, and Pay again is closed while it waits; declining opens it again and keeps the record", async () => {
    const w = await rejected();
    const r = await w.ask();
    await expect(w.ask(w.maker, { ...PROOF, reference: "CHQ-2" })).rejects.toThrow(/already waiting/i);
    await expect(retryPayment(w.post, w.t1.id)).rejects.toThrow(/paid outside the bank/i);
    expect((await payAgainOptions(w.post, [w.t1.id]))[w.t1.id]).toMatchObject({ problem: expect.stringMatching(/paid outside the bank/i) });
    await expect(declinePaidOutsideBank(w.certifier, r.id, " ")).rejects.toThrow(/reason/i);
    await declinePaidOutsideBank(w.certifier, r.id, "No cheque stub on file");
    await expect(approvePaidOutsideBank(w.certifier, r.id)).rejects.toThrow(/already been decided/i);
    expect((await w.payment()).status).toBe("REJECTED");
    const again = await w.ask(); // the same reference may be asked for again after a decline
    await approvePaidOutsideBank(w.certifier, again.id);
    expect((await w.requests()).map((x) => x.status)).toEqual(["DECLINED", "APPROVED"]);
  }, 120_000);

  it("is approved only once, and then Pay again is closed for good", async () => {
    const w = await rejected();
    const r = await w.ask();
    const both = await Promise.allSettled([approvePaidOutsideBank(w.certifier, r.id), approvePaidOutsideBank(w.post, r.id)]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await w.events()).filter((e) => e.outcome === "PAID")).toHaveLength(1);
    await expect(retryPayment(w.post, w.t1.id)).rejects.toThrow(/only a failed payment/i);
    await expect(w.ask(w.maker, { ...PROOF, reference: "CHQ-3" })).rejects.toThrow(/only a rejected payment/i);
  }, 120_000);

  it("is approved only where the batch could be marked paid: certified, no critical finding, no hold, still what was approved", async () => {
    const uncertified = await world();
    const [, t] = await uncertified.txns();
    await recordPaymentOutcome(uncertified.post, t.id, "REJECTED", { reason: "Bank refused: account dormant" });
    const r0 = await requestPaidOutsideBank(uncertified.maker, t.id, PROOF);
    await expect(approvePaidOutsideBank(uncertified.certifier, r0.id)).rejects.toThrow(/not been reconciled before payment/i);

    const w = await rejected();
    const r = await w.ask();
    await db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: w.run.id, category: "SUSPECTED_FRAUD", description: "Test finding", status: "OPEN", raisedBy: "x", raisedByUserId: "x" } });
    await expect(approvePaidOutsideBank(w.certifier, r.id)).rejects.toThrow(/open critical finding/i);
    const held = await rejected();
    const r2 = await held.ask();
    await db.paymentException.create({ data: { organizationId: held.t.org.id, runId: held.run.id, key: "SHARED_ACCOUNT:test", category: "SHARED_ACCOUNT", severity: "CRITICAL", detail: {}, raisedBy: "x", raisedByUserId: "x" } });
    await expect(approvePaidOutsideBank(held.certifier, r2.id)).rejects.toThrow(/payment hold/i);
    const moved = await rejected();
    const r3 = await moved.ask();
    await db.paymentTransaction.update({ where: { id: moved.t2.id }, data: { amount: { increment: 1 } } });
    await expect(approvePaidOutsideBank(moved.certifier, r3.id)).rejects.toThrow(/approved/i);
    expect((await moved.payment()).status).toBe("REJECTED");
  }, 240_000);

  it("is never approved in a demo company", async () => {
    const w = await rejected();
    const r = await w.ask();
    await db.organization.update({ where: { id: w.t.org.id }, data: { isDemo: true } });
    await expect(approvePaidOutsideBank(w.certifier, r.id)).rejects.toThrow(/demo company/i);
    expect((await w.payment()).status).toBe("REJECTED");
  }, 120_000);

  it("is private to the company", async () => {
    const w = await rejected();
    const r = await w.ask();
    const o = await isolatedOrg();
    const intruder = o.ctx("COMPANY_ADMIN", null, 9);
    await expect(requestPaidOutsideBank(intruder, w.t1.id, PROOF)).rejects.toThrow(/not found/i);
    await expect(approvePaidOutsideBank(intruder, r.id)).rejects.toThrow(/not found/i);
    await expect(declinePaidOutsideBank(intruder, r.id, "Not ours")).rejects.toThrow(/not found/i);
    expect(await paidOutsideBankOptions(intruder, [w.t1.id])).toEqual({});
  }, 120_000);

  it("is evidence in the database: a request is never removed, what was asked is never changed, and a decided one is final", async () => {
    const w = await rejected();
    const r = await w.ask();
    await expect(db.paymentOutsideBankRequest.delete({ where: { id: r.id } })).rejects.toThrow();
    await expect(db.paymentOutsideBankRequest.update({ where: { id: r.id }, data: { reference: "CHANGED" } })).rejects.toThrow();
    await expect(db.paymentOutsideBankRequest.update({ where: { id: r.id }, data: { status: "APPROVED", decidedBy: "x", decidedByUserId: w.maker.userId, decidedAt: new Date() } })).rejects.toThrow();
    await declinePaidOutsideBank(w.certifier, r.id, "No cheque stub on file");
    await expect(db.paymentOutsideBankRequest.update({ where: { id: r.id }, data: { decisionNote: "edited" } })).rejects.toThrow();
  }, 120_000);

  it("is offered on the payments screen: ask, then approve or decline for someone else", async () => {
    const w = await rejected();
    expect((await paidOutsideBankOptions(w.maker, [w.t1.id, w.t2.id]))[w.t1.id]).toEqual({ canAsk: true, request: null });
    expect((await paidOutsideBankOptions(w.maker, [w.t2.id]))[w.t2.id]).toBeUndefined();
    sess.ctx = w.maker;
    expect(await requestPaidOutsideBankAction(w.t1.id, PROOF)).toMatchObject({ ok: true });
    const mine = (await paidOutsideBankOptions(w.maker, [w.t1.id]))[w.t1.id];
    expect(mine).toMatchObject({ canAsk: false, request: { reference: "CHQ-004512", canDecide: false } });
    const theirs = (await paidOutsideBankOptions(w.certifier, [w.t1.id]))[w.t1.id];
    expect(theirs.request).toMatchObject({ canDecide: true, requestedBy: w.maker.name });
    sess.ctx = w.certifier;
    expect(await declinePaidOutsideBankAction(theirs.request!.id, "No cheque stub on file")).toMatchObject({ ok: true });
    sess.ctx = w.maker;
    await requestPaidOutsideBankAction(w.t1.id, PROOF);
    sess.ctx = w.certifier;
    const live = (await w.requests()).at(-1)!;
    expect(await approvePaidOutsideBankAction(live.id)).toMatchObject({ ok: true });
    expect((await w.payment()).status).toBe("PAID");
  }, 120_000);

  it("is labelled on the payments screen once approved, for anyone who may see the payments, and only then", async () => {
    const w = await rejected();
    const auditor = w.t.ctx("AUDITOR", null, 7); // sees the payments, can act on none: the words appear only as the label
    const labels = async () => {
      sess.ctx = auditor;
      return renderToStaticMarkup(await TransactionsPage({ searchParams: Promise.resolve({}) })).split("Paid outside the bank").length - 1;
    };
    const r = await w.ask();
    expect(await labels()).toBe(0); // asked for is not paid
    await approvePaidOutsideBank(w.certifier, r.id);
    expect(await labels()).toBe(1); // the other payment, paid through the bank, carries none
  }, 120_000);

  it("never appears in a bank file, waiting or approved", async () => {
    const w = await rejected();
    const r = await w.ask();
    const listed = async () => (await paymentFilePreview(w.maker, w.run.id)).rows.length;
    expect(await listed()).toBe(0);
    await approvePaidOutsideBank(w.certifier, r.id);
    expect(await listed()).toBe(0);
  }, 120_000);
});

