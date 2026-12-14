import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { approveRun, lockRun, returnRun, reviewRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { createEmployee } from "@/server/services/employees";
import { createPaymentBatches, markBatchPaid, reconcileBatch } from "@/server/services/payments";
import { certifyPrePayment, recordTieOut } from "@/server/services/payroll-tie-out";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll controls phase 2, piece P1 (docs/plans/payroll-controls-phase2-plan.md; the founder's decisions of 2026-12-11):
 *  - the person who REVIEWED a payroll cannot approve it (separate reviewer and approver for companies with three or more eligible payroll users);
 *  - for exactly two, the small-company route stands: the preparer self-certifies the review and the second person examines the payroll evidence and approves, which is recorded
 *    as a COMPENSATING CONTROL and never as independent review;
 *  - a change to an approved payroll restarts review and approval;
 *  - whoever released a payment cannot certify the payroll's reconciliation (where payroll controls are on).
 * Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const EXAMINED = "I read the payroll register, the variance explanations and the net pay list against last month.";

async function person(orgId: string, role: Ctx["role"], label: string) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@sep.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

/** A company with the given real people and a July payroll the first of them calculated. Payroll controls are on. */
async function world(roles: Ctx["role"][]) {
  const t = await isolatedOrg();
  await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const people: Ctx[] = [];
  for (const [i, role] of roles.entries()) people.push(await person(t.org.id, role, `p${i + 1}`));
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, calculatedBy: people[0].name, preparedByUserIds: [people[0].userId], calculationCount: 1 } });
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action, entityId: run.id }, orderBy: { createdAt: "asc" } });
  return { t, people, period, run, row, audit };
}

describe("a reviewer cannot approve the same payroll (three or more eligible payroll users)", () => {
  it("refuses the reviewer, and the preparer, and lets a third person approve", async () => {
    const w = await world(["COMPANY_ADMIN", "FINANCE", "FINANCE"]);
    const [prep, reviewer, approver] = w.people;
    await reviewRun(reviewer, w.run.id);
    await submitForApproval(prep, w.run.id);
    await expect(approveRun(reviewer, w.run.id)).rejects.toThrow(/reviewed this payroll/i);
    await expect(approveRun(prep, w.run.id)).rejects.toThrow(/prepared or submitted/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
    await approveRun(approver, w.run.id);
    const run = await w.row();
    expect(run).toMatchObject({ status: "APPROVED", approvedByUserId: approver.userId, reviewedByUserId: reviewer.userId, selfReviewed: false });
  }, 120_000);

  it("needs no written examination when the review was independent", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await reviewRun(w.people[1], w.run.id);
    await submitForApproval(w.people[0], w.run.id);
    await approveRun(w.people[2], w.run.id);
    const [entry] = await w.audit("PAYROLL_APPROVAL");
    expect(entry.newValue).toMatchObject({ reviewKind: "INDEPENDENT" });
  }, 120_000);
});

describe("exactly two eligible payroll users: the small-company route, recorded as a compensating control", () => {
  it("does not let an independent reviewer approve what they reviewed, and says to use the small-company route", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const [prep, other] = w.people;
    await reviewRun(other, w.run.id);
    await submitForApproval(prep, w.run.id);
    await expect(approveRun(other, w.run.id)).rejects.toThrow(/small-company route/i);
    await expect(approveRun(prep, w.run.id)).rejects.toThrow(); // the Payroll Administrator holds no approval right (and would be barred as preparer anyway)
    // nobody can approve it as it stands; send it back and use the small-company route
    await returnRun(other, w.run.id, "Reviewer cannot also approve: use the small-company route");
    expect((await w.row()).reviewedByUserId).toBeNull();
  }, 120_000);

  it("lets the preparer self-certify the review, and the second person approve only after recording that they examined the evidence", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const [prep, other] = w.people;
    await reviewRun(prep, w.run.id);
    await submitForApproval(prep, w.run.id);
    expect((await w.row()).selfReviewed).toBe(true);
    await expect(approveRun(other, w.run.id)).rejects.toThrow(/examin/i);
    await expect(approveRun(other, w.run.id, { examination: "   " })).rejects.toThrow(/examin/i);
    await expect(approveRun(other, w.run.id, { examination: "ok" })).rejects.toThrow(/examin/i); // a few words are not an examination
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
    await approveRun(other, w.run.id, { examination: EXAMINED });
    expect((await w.row()).status).toBe("APPROVED");
    const [entry] = await w.audit("PAYROLL_APPROVAL");
    expect(entry.newValue).toMatchObject({ reviewKind: "COMPENSATING_CONTROL", compensatingControl: true, examination: EXAMINED });
    expect(JSON.stringify(entry.newValue)).toMatch(/not independent review/i);
  }, 120_000);

  it("never calls the preparer's own review independent: the audit record and the run say it was a self-review", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await reviewRun(w.people[0], w.run.id);
    const [entry] = await w.audit("PAYROLL_REVIEWED");
    expect(entry.newValue).toMatchObject({ selfReviewed: true });
  }, 120_000);
});

describe("a change to an approved payroll restarts review and approval", () => {
  it("cannot be recalculated once approved; sending it back clears the review and the approval, and it must be reviewed and approved afresh", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    const [prep, reviewer, approver] = w.people;
    await reviewRun(reviewer, w.run.id);
    await submitForApproval(prep, w.run.id);
    await approveRun(approver, w.run.id);
    const firstApproval = (await w.row()).approvedAt!;
    await expect(runPayroll(prep, w.period.id)).rejects.toThrow(/cannot be recalculated/i);
    await expect(runPayroll(approver, w.period.id)).rejects.toThrow(/cannot be recalculated/i);
    await returnRun(approver, w.run.id, "A figure has to change");
    const sent = await w.row();
    expect(sent).toMatchObject({ status: "CALCULATED", approvedByUserId: null, approvedAt: null, reviewedByUserId: null, reviewedAt: null, submittedByUserId: null });
    await expect(approveRun(approver, w.run.id)).rejects.toThrow(/submitted for approval first/i);
    // the whole sequence again
    await reviewRun(reviewer, w.run.id);
    await submitForApproval(prep, w.run.id);
    await approveRun(approver, w.run.id);
    expect((await w.row()).approvedAt!.getTime()).toBeGreaterThan(firstApproval.getTime());
  }, 120_000);
});

/**
 * Where payroll controls are on, a payroll is certified before payment by someone independent, and after payment it is reconciled only on PROOF that the money was paid: a bank
 * statement with the bank's own reference for every payment (payroll controls P6). These two steps stand in front of the separation rules this file tests; they change none of them.
 */
async function certifyBeforePayment(by: Ctx, runId: string) {
  await certifyPrePayment(by, runId);
}
async function loadStatements(by: Ctx, runId: string) {
  for (const b of await db.paymentBatch.findMany({ where: { runId } })) {
    const list = await db.paymentTransaction.findMany({ where: { batchId: b.id } });
    await reconcileBatch(by, b.id, ["account_number,amount,reference,status", ...list.map((x, n) => `${x.accountNumber},${x.amount.toFixed(2)},STMT-${b.id.slice(-4)}-${n},PAID`)].join("\n"));
  }
}

/** A locked payroll with two payment batches, as in the tie-out tests. Fabricated people prepare, approve and lock; the people who release and certify are real users. */
async function paidWorld(opts: { realUsers: Ctx["role"][]; controls: boolean }) {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const people: Ctx[] = [];
  for (const [i, role] of opts.realUsers.entries()) people.push(await person(t.org.id, role, `q${i + 1}`));
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId], taxRuleVersion: "test", totalNet: 200000, totalGross: 200000, calculationCount: 1 },
  });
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
  // the controls switch is set after the payroll is locked, so the review step does not interfere with setting the payroll up
  if (opts.controls) await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const batches = await createPaymentBatches(people[0], run.id);
  return { t, people, run, batches };
}

describe("the person who released a payment cannot certify its reconciliation", () => {
  it("refuses the releaser, and lets somebody else certify, where payroll controls are on", async () => {
    const w = await paidWorld({ realUsers: ["FINANCE", "FINANCE", "PAYROLL_ADMIN"], controls: true });
    const [releaser, certifier] = w.people;
    await certifyBeforePayment(certifier, w.run.id);
    for (const b of w.batches) await markBatchPaid(releaser, b.id);
    await loadStatements(certifier, w.run.id);
    await expect(recordTieOut(releaser, w.run.id)).rejects.toThrow(/released a payment/i);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } })).status).toBe("PAID");
    await recordTieOut(certifier, w.run.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } })).status).toBe("RECONCILED");
  }, 180_000);

  it("refuses somebody who released only one of the batches too", async () => {
    // the third person certifies the reconciliation, so they must hold the right to (the Payroll Administrator does not)
    const w = await paidWorld({ realUsers: ["FINANCE", "FINANCE", "FINANCE"], controls: true });
    await certifyBeforePayment(w.people[2], w.run.id);
    await markBatchPaid(w.people[0], w.batches[0].id);
    await markBatchPaid(w.people[1], w.batches[1].id);
    await loadStatements(w.people[2], w.run.id);
    await expect(recordTieOut(w.people[1], w.run.id)).rejects.toThrow(/released a payment/i);
    await expect(recordTieOut(w.people[0], w.run.id)).rejects.toThrow(/released a payment/i);
    await recordTieOut(w.people[2], w.run.id);
  }, 180_000);

  it("is not applied to a company that has not switched payroll controls on (prospective: nothing already running changes)", async () => {
    const w = await paidWorld({ realUsers: ["FINANCE", "FINANCE", "PAYROLL_ADMIN"], controls: false });
    for (const b of w.batches) await markBatchPaid(w.people[0], b.id);
    await recordTieOut(w.people[0], w.run.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } })).status).toBe("RECONCILED");
  }, 180_000);

  it("allows the company's only eligible payroll user to certify, and records that it was the releaser", async () => {
    const w = await paidWorld({ realUsers: ["FINANCE"], controls: true });
    await certifyBeforePayment(w.people[0], w.run.id); // the only payroll user: nobody else to ask
    for (const b of w.batches) await markBatchPaid(w.people[0], b.id);
    await loadStatements(w.people[0], w.run.id);
    await recordTieOut(w.people[0], w.run.id);
    const entry = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PAYROLL_TIED_OUT", entityId: w.run.id } });
    expect(entry.newValue).toMatchObject({ releaserCertified: true });
  }, 180_000);
});
