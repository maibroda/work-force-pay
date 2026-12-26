import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { approveRun, lockRun, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { recordTieOut } from "@/server/services/payroll-tie-out";
import {
  approveWaiver,
  liveWaiverForRun,
  rejectWaiver,
  requestWaiver,
  waiverFigures,
  waiverFollowUpTracking,
  withdrawWaiver,
} from "@/server/services/reconciliation-waiver";
import { openCriticalFindings, raiseFinding, resolveFinding } from "@/server/services/reconciliation-findings";
import { isolatedOrg } from "../helpers";

/**
 * Payroll governance step 4a (docs/plans/payroll-governance-plan.md): the reconciliation waiver. A locked payroll whose payslips, ledger and bank payments do not agree to the
 * kobo can be waived only through a request with a reason and the outstanding items, approved by a DIFFERENT person. A waiver is an indicator: it NEVER makes the payroll
 * Reconciled, and the real tie-out result is kept as it was. A critical finding blocks the waiver and the tie-out until it is resolved. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** A locked payroll for two invented people on two banks, posted to the ledger, with payment batches made. Net pay is N200,000.00 in all three places. */
async function world(opts: { batches?: boolean } = {}) {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const releaser = t.ctx("FINANCE", null, 3);
  const tier = t.ctx("FINANCE", null, 4);
  const requester = t.ctx("FINANCE", null, 5);
  const waiverApprover = t.ctx("COMPANY_ADMIN", null, 2);
  const finder = t.ctx("PAYROLL_ADMIN", null, 2);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test" } });
  const banks = ["GTBank", "Access Bank"];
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
  /** The bank pays N`naira` more than the payslips, in a way a bank file can: one payment and its batch total, together. */
  const bankOut = async (naira: number) => {
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: naira } } });
    await db.paymentBatch.update({ where: { id: batches[0].id }, data: { totalAmount: { increment: naira } } });
  };
  const status = async () => (await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status;
  /** Marks every batch paid: a tie-out waits for that (2026-12-24). */
  const pay = async () => {
    for (const b of batches) await markBatchPaid(releaser, b.id);
  };
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action }, orderBy: { createdAt: "asc" } });
  const item = (category: string, amount: string, note = "") => ({ category, amount, note });
  return { t, prep, approver, locker, releaser, tier, requester, waiverApprover, finder, period, run, batches, bankOut, pay, status, audit, item };
}

const WHY = "The bank returned a salary; it will be re-paid and matched next week.";

describe("what a waiver is measured against", () => {
  it("reports the real figures, the gap, the missing figures and the materiality threshold (N10,000 on a N200,000 payroll)", async () => {
    const w = await world();
    await w.bankOut(250);
    const f = await waiverFigures(w.t.org.id, w.run.id);
    expect(f.gap).toBe(25000); // N250.00
    expect(f.threshold).toBe(1_000_000); // N10,000.00: 0.1% of N200,000 is only N200
    expect(f.missing).toEqual([]);
    expect(f.structural).toEqual([]);
  }, 120_000);
});

describe("asking for a waiver", () => {
  it("is recorded with the reason, the outstanding items and the real tie-out result as it stood, and is audited; the payroll is not changed", async () => {
    const w = await world();
    await w.bankOut(250);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00", "Returned: account closed")] });
    const live = await liveWaiverForRun(w.t.org.id, w.run.id);
    expect(live).toMatchObject({ status: "REQUESTED", live: true, requestedByUserId: w.requester.userId, reason: WHY });
    expect([live?.payslipTotal.toFixed(2), live?.ledgerTotal?.toFixed(2), live?.bankTotal?.toFixed(2), live?.differenceTotal.toFixed(2), live?.materialityThreshold.toFixed(2), live?.unexplained.toFixed(2)]).toEqual([
      "200000.00", "200000.00", "200250.00", "250.00", "10000.00", "0.00",
    ]);
    expect(live?.items.map((i) => [i.category, i.amount.toFixed(2), i.note])).toEqual([["RETURNED_PAYMENT", "250.00", "Returned: account closed"]]);
    expect(await w.status()).toBe("LOCKED");
    expect((await w.audit("RECONCILIATION_WAIVER_REQUESTED")).length).toBe(1);
  }, 120_000);

  it("is refused for a payroll that can simply be tied out", async () => {
    const w = await world();
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "10.00")] })).rejects.toThrow(/can be tied out/i);
  }, 120_000);

  it("says the tie-out waits for payment when the figures agree but nothing is marked paid, and says it can be done now once paid", async () => {
    const w = await world();
    const input = { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "10.00")] };
    await expect(requestWaiver(w.requester, w.run.id, input)).rejects.toThrow(/can be tied out once it is paid.*not marked paid/i);
    await w.pay();
    await expect(requestWaiver(w.requester, w.run.id, input)).rejects.toThrow(/can be tied out now/i);
  }, 120_000);

  it("is refused for a payroll that is not posted yet, and for one that is already reconciled", async () => {
    const w = await world();
    await w.pay();
    await recordTieOut(w.tier, w.run.id);
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "10.00")] })).rejects.toThrow(/already been tied out|reconciled/i);
    const draft = await db.payrollRun.create({ data: { organizationId: w.t.org.id, periodId: w.period.id, runNumber: 2, type: "SUPPLEMENTARY", status: "CALCULATED", employeeCount: 0, taxRuleVersion: "test" } });
    await expect(requestWaiver(w.requester, draft.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "10.00")] })).rejects.toThrow(/posted/i);
  }, 120_000);

  it("is open to Finance, the Payroll Administrator and the Company Administrator, and to nobody else", async () => {
    const w = await world();
    await w.bankOut(250);
    const input = { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00")] };
    for (const role of ["HR_ADMIN", "AUDITOR", "OPERATIONS", "SUPER_ADMIN", "EMPLOYEE"] as const) {
      await expect(requestWaiver(w.t.ctx(role, null, 9), w.run.id, input), role).rejects.toThrow();
    }
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).toBeNull();
    await requestWaiver(w.t.ctx("PAYROLL_ADMIN", null, 9), w.run.id, input);
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).not.toBeNull();
  }, 120_000);

  it("needs a reason, the outstanding items, and items that are real amounts in ordinary categories", async () => {
    const w = await world();
    await w.bankOut(250);
    const ok = { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00")] };
    await expect(requestWaiver(w.requester, w.run.id, { ...ok, reason: " " })).rejects.toThrow(/reason/i);
    await expect(requestWaiver(w.requester, w.run.id, { ...ok, items: [] })).rejects.toThrow(/outstanding item/i);
    await expect(requestWaiver(w.requester, w.run.id, { ...ok, items: [w.item("RETURNED_PAYMENT", "0")] })).rejects.toThrow(/above zero/i);
    await expect(requestWaiver(w.requester, w.run.id, { ...ok, items: [w.item("RETURNED_PAYMENT", "12.345")] })).rejects.toThrow(/kobo/i);
    await expect(requestWaiver(w.requester, w.run.id, { ...ok, items: [w.item("MAGIC", "250.00")] })).rejects.toThrow(/not a category/i);
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).toBeNull();
  }, 120_000);

  it("refuses a critical category as an item, and items that add up to more than the difference", async () => {
    const w = await world();
    await w.bankOut(250);
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("SUSPECTED_FRAUD", "250.00")] })).rejects.toThrow(/critical/i);
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "200.00"), w.item("BANK_CHARGE", "100.00")] })).rejects.toThrow(/more than the difference/i);
  }, 120_000);

  it("refuses a material difference that is not explained, and one that is explained but not investigated; accepts it once both are done", async () => {
    const w = await world();
    await w.bankOut(30000); // N30,000 is material (threshold N10,000)
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "Checked", items: [w.item("PAYMENT_IN_TRANSIT", "15000.00", "In transit")] })).rejects.toThrow(/unexplained/i);
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("PAYMENT_IN_TRANSIT", "30000.00", "In transit")] })).rejects.toThrow(/investigat/i);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "Phoned the bank: the transfer was released and clears on Monday.", items: [w.item("PAYMENT_IN_TRANSIT", "30000.00", "Transfer in transit")] });
    expect((await liveWaiverForRun(w.t.org.id, w.run.id))?.investigation).toMatch(/clears on Monday/);
  }, 120_000);

  it("adds related differences together before judging materiality: two N6,000 items on one N12,000 gap are material", async () => {
    const w = await world();
    await w.bankOut(12000);
    await expect(
      requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("PAYMENT_IN_TRANSIT", "6000.00", "One transfer"), w.item("RETURNED_PAYMENT", "6000.00", "Another")] }),
    ).rejects.toThrow(/investigat/i);
  }, 120_000);

  it("allows a missing figure to be the outstanding matter, with a reason, and records which figure is missing", async () => {
    const w = await world({ batches: false });
    await requestWaiver(w.requester, w.run.id, { reason: "Salaries were paid from the company's own bank portal, not through the system.", investigation: "", items: [] });
    const live = await liveWaiverForRun(w.t.org.id, w.run.id);
    expect(live?.missingFigures).toEqual(["bank"]);
    expect(live?.bankTotal).toBeNull();
  }, 120_000);

  it("refuses when the payment batch totals do not equal the payments inside them: that is damaged data to fix, not a difference to waive", async () => {
    const w = await world();
    const txn = await db.paymentTransaction.findFirstOrThrow({ where: { batchId: w.batches[0].id } });
    await db.paymentTransaction.update({ where: { id: txn.id }, data: { amount: { increment: 1 } } }); // the batch header total is left alone
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "1.00")] })).rejects.toThrow(/batch totals/i);
  }, 120_000);

  it("allows one live request per payroll, and a new one after the first was rejected", async () => {
    const w = await world();
    await w.bankOut(250);
    const input = { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00")] };
    await requestWaiver(w.requester, w.run.id, input);
    await expect(requestWaiver(w.requester, w.run.id, input)).rejects.toThrow(/already/i);
    const first = (await liveWaiverForRun(w.t.org.id, w.run.id))!;
    await rejectWaiver(w.waiverApprover, first.id, "Please attach the bank's returned-payment advice.");
    await requestWaiver(w.requester, w.run.id, input);
    expect((await liveWaiverForRun(w.t.org.id, w.run.id))?.id).not.toBe(first.id);
  }, 120_000);
});

describe("approving a waiver", () => {
  async function requested(naira = 250, category = "RETURNED_PAYMENT") {
    const w = await world();
    await w.bankOut(naira);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: naira >= 10000 ? "Checked with the bank." : "", items: [w.item(category, naira.toFixed(2), "Explained")] });
    return { ...w, waiver: (await liveWaiverForRun(w.t.org.id, w.run.id))! };
  }

  it("is not approved while the payroll has an open payment hold", async () => {
    const w = await requested();
    await db.paymentException.create({ data: { organizationId: w.t.org.id, runId: w.run.id, key: "REPLACED_PAYMENT_PAID:test", category: "REPLACED_PAYMENT_PAID", severity: "CRITICAL", detail: {}, raisedBy: "x", raisedByUserId: "x" } });
    await expect(approveWaiver(w.waiverApprover, w.waiver.id, "")).rejects.toThrow(/payment hold/i);
    expect((await liveWaiverForRun(w.t.org.id, w.run.id))?.status).toBe("REQUESTED");
  }, 120_000);

  it("is done by a different person: the decision, who and when are recorded, a follow-up is set, and it is audited", async () => {
    const w = await requested();
    await approveWaiver(w.waiverApprover, w.waiver.id, "Agreed to the bank advice.");
    const a = (await liveWaiverForRun(w.t.org.id, w.run.id))!;
    expect(a).toMatchObject({ status: "APPROVED", live: true, decidedByUserId: w.waiverApprover.userId, decisionNote: "Agreed to the bank advice.", followUpStatus: "OPEN" });
    expect(a.decidedAt).toBeInstanceOf(Date);
    expect(a.followUpDueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await w.audit("RECONCILIATION_WAIVER_APPROVED")).length).toBe(1);
  }, 120_000);

  it("never makes the payroll Reconciled: it stays Approved and posted, and the real tie-out result is kept as it was", async () => {
    const w = await requested();
    await approveWaiver(w.waiverApprover, w.waiver.id, "");
    expect(await w.status()).toBe("LOCKED");
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/payslips and bank/i); // the figures still do not agree, waiver or not
    expect(await w.status()).toBe("LOCKED");
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect([run.tieOutAt, run.tieOutBy, run.tieOutBankTotal]).toEqual([null, null, null]);
    const kept = (await liveWaiverForRun(w.t.org.id, w.run.id))!;
    expect([kept.payslipTotal.toFixed(2), kept.bankTotal?.toFixed(2)]).toEqual(["200000.00", "200250.00"]);
  }, 120_000);

  it("is refused for the person who asked, for the person who prepared or submitted the payroll, and for anyone without the permission", async () => {
    const w = await requested();
    await expect(approveWaiver(w.requester, w.waiver.id, "")).rejects.toThrow(/asked for it/i);
    await expect(approveWaiver(w.prep, w.waiver.id, "")).rejects.toThrow(/prepared or submitted/i); // the preparer holds the permission but is not independent
    await expect(approveWaiver(w.t.ctx("HR_ADMIN", null, 9), w.waiver.id, "")).rejects.toThrow();
    await expect(approveWaiver(w.t.ctx("AUDITOR", null, 9), w.waiver.id, "")).rejects.toThrow();
    await expect(approveWaiver(w.t.ctx("SUPER_ADMIN", null, 9), w.waiver.id, "")).rejects.toThrow();
    expect((await liveWaiverForRun(w.t.org.id, w.run.id))?.status).toBe("REQUESTED");
  }, 120_000);

  it("is refused when the figures have changed since it was asked for: it has to be asked for again", async () => {
    const w = await requested();
    await w.bankOut(5);
    await expect(approveWaiver(w.waiverApprover, w.waiver.id, "")).rejects.toThrow(/changed/i);
    expect((await liveWaiverForRun(w.t.org.id, w.run.id))?.status).toBe("REQUESTED");
  }, 120_000);

  it("is refused for a waiver that has already been decided", async () => {
    const w = await requested();
    await approveWaiver(w.waiverApprover, w.waiver.id, "");
    await expect(approveWaiver(w.t.ctx("FINANCE", null, 8), w.waiver.id, "")).rejects.toThrow(/already|not waiting/i);
  }, 120_000);

  it("can be rejected, with a reason, by a different person: the payroll is unchanged and the record stays", async () => {
    const w = await requested();
    await expect(rejectWaiver(w.waiverApprover, w.waiver.id, " ")).rejects.toThrow(/reason/i);
    await expect(rejectWaiver(w.requester, w.waiver.id, "No")).rejects.toThrow(/asked for it/i);
    await rejectWaiver(w.waiverApprover, w.waiver.id, "Not enough evidence.");
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).toBeNull();
    const row = await db.reconciliationWaiver.findUniqueOrThrow({ where: { id: w.waiver.id } });
    expect(row).toMatchObject({ status: "REJECTED", live: null, decisionNote: "Not enough evidence." });
    expect(await w.status()).toBe("LOCKED");
    expect((await w.audit("RECONCILIATION_WAIVER_REJECTED")).length).toBe(1);
  }, 120_000);

  it("can be withdrawn by the person who asked, and only by them", async () => {
    const w = await requested();
    await expect(withdrawWaiver(w.waiverApprover, w.waiver.id)).rejects.toThrow(/asked for it/i);
    await withdrawWaiver(w.requester, w.waiver.id);
    expect((await db.reconciliationWaiver.findUniqueOrThrow({ where: { id: w.waiver.id } })).status).toBe("WITHDRAWN");
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).toBeNull();
  }, 120_000);

  it("belongs to one company: another company's people cannot see, decide or withdraw it", async () => {
    const w = await requested();
    const other = await isolatedOrg();
    const stranger = other.ctx("FINANCE", null, 7);
    await expect(approveWaiver(stranger, w.waiver.id, "")).rejects.toThrow(/not found/i);
    await expect(rejectWaiver(stranger, w.waiver.id, "x")).rejects.toThrow(/not found/i);
    expect(await liveWaiverForRun(other.org.id, w.run.id)).toBeNull();
  }, 120_000);
});

describe("after a waiver", () => {
  it("completes its follow-up when the payroll is later tied out for real, and the waived indicator goes", async () => {
    const w = await world();
    await w.bankOut(250);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00", "Returned")] });
    await approveWaiver(w.waiverApprover, (await liveWaiverForRun(w.t.org.id, w.run.id))!.id, "");
    await w.bankOut(-250); // the returned payment is re-paid and matched: the bank now agrees
    await w.pay();
    await recordTieOut(w.tier, w.run.id);
    expect(await w.status()).toBe("RECONCILED");
    expect(await liveWaiverForRun(w.t.org.id, w.run.id)).toBeNull();
    const row = await db.reconciliationWaiver.findFirstOrThrow({ where: { runId: w.run.id } });
    expect(row).toMatchObject({ status: "APPROVED", live: null, followUpStatus: "DONE" });
    expect(row.followUpDoneAt).toBeInstanceOf(Date);
  }, 120_000);

  it("is tracked: open until the due date, overdue after it, done once reconciled, for this company only", async () => {
    const w = await world();
    await w.bankOut(250);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00", "Returned")] });
    await approveWaiver(w.waiverApprover, (await liveWaiverForRun(w.t.org.id, w.run.id))!.id, "");
    const due = (await liveWaiverForRun(w.t.org.id, w.run.id))!.followUpDueOn!;
    const before = await waiverFollowUpTracking(w.t.org.id, new Date(`${due}T08:00:00Z`));
    expect(before.items.map((i) => i.state)).toEqual(["OPEN"]);
    expect(before).toMatchObject({ open: 1, overdue: 0 });
    const after = await waiverFollowUpTracking(w.t.org.id, new Date(new Date(`${due}T00:00:00Z`).getTime() + 36 * 3600 * 1000));
    expect(after.items.map((i) => i.state)).toEqual(["OVERDUE"]);
    expect(after).toMatchObject({ open: 1, overdue: 1 });
    expect((await waiverFollowUpTracking((await isolatedOrg()).org.id)).items).toEqual([]);
    await w.bankOut(-250);
    await w.pay();
    await recordTieOut(w.tier, w.run.id);
    expect((await waiverFollowUpTracking(w.t.org.id)).open).toBe(0);
  }, 120_000);
});

describe("critical findings", () => {
  it("are raised in one of the five centrally fixed categories, with a description, and audited", async () => {
    const w = await world();
    await expect(raiseFinding(w.finder, w.run.id, "SOMETHING_ELSE", "x", null)).rejects.toThrow(/category/i);
    await expect(raiseFinding(w.finder, w.run.id, "DUPLICATE_PAYMENT", " ", null)).rejects.toThrow(/describe/i);
    await expect(raiseFinding(w.t.ctx("HR_ADMIN", null, 9), w.run.id, "DUPLICATE_PAYMENT", "Staff No1 paid twice", null)).rejects.toThrow();
    await raiseFinding(w.finder, w.run.id, "DUPLICATE_PAYMENT", "Staff No1 appears in two payment batches", "100000.55");
    const open = await openCriticalFindings(w.t.org.id, w.run.id);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ category: "DUPLICATE_PAYMENT", status: "OPEN", raisedByUserId: w.finder.userId });
    expect(open[0].amount?.toFixed(2)).toBe("100000.55");
    expect((await w.audit("RECONCILIATION_FINDING_RAISED")).length).toBe(1);
  }, 120_000);

  it("block the tie-out even when the three figures agree, until they are resolved", async () => {
    const w = await world();
    await w.pay(); // paid before the finding is raised: an open finding also stops payments
    await raiseFinding(w.finder, w.run.id, "SUSPECTED_FRAUD", "A bank account was changed the day before the payment file", null);
    await expect(recordTieOut(w.tier, w.run.id)).rejects.toThrow(/critical finding/i);
    expect(await w.status()).toBe("PAID"); // the refusal changed nothing
    const f = (await openCriticalFindings(w.t.org.id, w.run.id))[0];
    await resolveFinding(w.waiverApprover, f.id, "Checked with the employee and the bank: the change was genuine and authorised in writing.");
    await recordTieOut(w.tier, w.run.id);
    expect(await w.status()).toBe("RECONCILED");
  }, 120_000);

  it("block a waiver request and a waiver approval", async () => {
    const w = await world();
    await w.bankOut(250);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00")] });
    const waiver = (await liveWaiverForRun(w.t.org.id, w.run.id))!;
    await raiseFinding(w.finder, w.run.id, "UNAUTHORISED_BANKING_CHANGE", "Account number changed without a change request", null);
    await expect(approveWaiver(w.waiverApprover, waiver.id, "")).rejects.toThrow(/critical finding/i);
    await withdrawWaiver(w.requester, waiver.id);
    await expect(requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00")] })).rejects.toThrow(/critical finding/i);
  }, 120_000);

  it("are resolved only with a written resolution, by a different person who holds the waiver permission", async () => {
    const w = await world();
    await raiseFinding(w.finder, w.run.id, "PAYROLL_DATA_MANIPULATION", "Net pay on a payslip was edited after approval", null);
    const f = (await openCriticalFindings(w.t.org.id, w.run.id))[0];
    await expect(resolveFinding(w.waiverApprover, f.id, " ")).rejects.toThrow(/resolution/i);
    await expect(resolveFinding(w.finder, f.id, "Looked fine to me")).rejects.toThrow(/raised it/i);
    await expect(resolveFinding(w.t.ctx("HR_ADMIN", null, 9), f.id, "Fine")).rejects.toThrow();
    await resolveFinding(w.waiverApprover, f.id, "Traced to a corrected typing error; the audit log shows the original and the correction, both authorised.");
    expect(await openCriticalFindings(w.t.org.id, w.run.id)).toHaveLength(0);
    const row = await db.reconciliationFinding.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ status: "RESOLVED", resolvedByUserId: w.waiverApprover.userId });
    expect(row.resolvedAt).toBeInstanceOf(Date);
    await expect(resolveFinding(w.waiverApprover, f.id, "Again")).rejects.toThrow(/already/i);
    expect((await w.audit("RECONCILIATION_FINDING_RESOLVED")).length).toBe(1);
  }, 120_000);

  it("belong to one company: another company cannot see, raise against or resolve them", async () => {
    const w = await world();
    await raiseFinding(w.finder, w.run.id, "DUPLICATE_PAYMENT", "Paid twice", null);
    const other = await isolatedOrg();
    expect(await openCriticalFindings(other.org.id, w.run.id)).toHaveLength(0);
    await expect(raiseFinding(other.ctx("FINANCE", null, 7), w.run.id, "DUPLICATE_PAYMENT", "Paid twice", null)).rejects.toThrow(/not found/i);
    const f = (await openCriticalFindings(w.t.org.id, w.run.id))[0];
    await expect(resolveFinding(other.ctx("FINANCE", null, 7), f.id, "Fine")).rejects.toThrow(/not found/i);
  }, 120_000);
});

describe("the database's own guard", () => {
  async function waived() {
    const w = await world();
    await w.bankOut(250);
    await requestWaiver(w.requester, w.run.id, { reason: WHY, investigation: "", items: [w.item("RETURNED_PAYMENT", "250.00", "Returned")] });
    return { ...w, waiver: (await liveWaiverForRun(w.t.org.id, w.run.id))! };
  }

  it("never deletes a waiver, its items or a finding, and never rewrites what was asked, why or against which figures", async () => {
    const w = await waived();
    await expect(db.reconciliationWaiver.delete({ where: { id: w.waiver.id } })).rejects.toThrow(/cannot be removed/i);
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { reason: "A different story" } })).rejects.toThrow(/cannot be changed/i);
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { requestedByUserId: "someone-else" } })).rejects.toThrow(/cannot be changed/i);
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { bankTotal: 200000 } })).rejects.toThrow(/cannot be changed/i);
    await expect(db.reconciliationWaiverItem.delete({ where: { id: w.waiver.items[0].id } })).rejects.toThrow(/cannot be/i);
    await expect(db.reconciliationWaiverItem.update({ where: { id: w.waiver.items[0].id }, data: { amount: 1 } })).rejects.toThrow(/cannot be/i);
    await raiseFinding(w.finder, w.run.id, "DUPLICATE_PAYMENT", "Paid twice", null);
    const f = (await openCriticalFindings(w.t.org.id, w.run.id))[0];
    await expect(db.reconciliationFinding.delete({ where: { id: f.id } })).rejects.toThrow(/cannot be removed/i);
    await expect(db.reconciliationFinding.update({ where: { id: f.id }, data: { description: "Nothing happened" } })).rejects.toThrow(/cannot be changed/i);
  }, 120_000);

  it("refuses an approval by the person who asked, whatever the application does, and a decided waiver cannot be reopened", async () => {
    const w = await waived();
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { status: "APPROVED", decidedBy: w.requester.name, decidedByUserId: w.requester.userId, decidedAt: new Date() } })).rejects.toThrow();
    await approveWaiver(w.waiverApprover, w.waiver.id, "");
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { status: "REQUESTED" } })).rejects.toThrow();
    await expect(db.reconciliationWaiver.update({ where: { id: w.waiver.id }, data: { decidedByUserId: "someone-else" } })).rejects.toThrow(/cannot be changed/i);
  }, 120_000);

  it("allows one live waiver per payroll, and only ordinary categories and only the five critical ones", async () => {
    const w = await waived();
    await expect(
      db.reconciliationWaiver.create({ data: { organizationId: w.t.org.id, runId: w.run.id, status: "REQUESTED", live: true, requestedBy: "x", requestedByUserId: "x", reason: "x", payslipTotal: 1, differenceTotal: 0, materialityThreshold: 1, unexplained: 0 } }),
    ).rejects.toThrow();
    await expect(db.reconciliationWaiverItem.create({ data: { waiverId: w.waiver.id, category: "SUSPECTED_FRAUD", amount: 1 } })).rejects.toThrow();
    await expect(
      db.reconciliationFinding.create({ data: { organizationId: w.t.org.id, runId: w.run.id, category: "ROUNDING", description: "x", status: "OPEN", raisedBy: "x", raisedByUserId: "x" } }),
    ).rejects.toThrow();
  }, 120_000);
});
