import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { approveRun, lockRun, returnRun, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { listRunStatusEvents } from "@/server/services/run-status";
import { isolatedOrg } from "../helpers";

/**
 * Payroll controls, phase A1 (docs/plans/payroll-controls-plan.md): every change of a payroll's status is written to a history that cannot be edited, saying WHO did it; and whoever
 * releases a payment is stored by user id, with their name and the time as they were. No pay figure, tax or deduction is touched. Invented data only.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const submitter2 = t.ctx("PAYROLL_ADMIN", null, 2);
  const approver = t.ctx("FINANCE", null, 2);
  const locker = t.ctx("COMPANY_ADMIN", null, 1);
  const releaser = t.ctx("FINANCE", null, 3);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 2, calculatedBy: prep.name, preparedByUserIds: [prep.userId] } });
  for (let i = 0; i < 2; i++) {
    const e = await createEmployee(hr, { firstName: "Staff", lastName: `No${i + 1}`, employmentDate: "2025-01-01", categoryId: t.guardId });
    await db.payrollRecord.create({
      data: {
        organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `Staff No${i + 1}`, categoryName: "Security Guard",
        bankName: "GTBank", accountNumber: `01234567${i}9`, accountName: `STAFF NO${i + 1}`,
        basisDays: 30, daysWorked: 30, monthlyGross: 100000, earnedGross: 100000, totalEarnings: 100000, pensionBase: 0, employeePension: 0, employerPension: 0,
        taxableIncome: 100000, paye: 0, totalDeductions: 0, netPay: 100000, employerCost: 120000, taxRuleVersion: "test", lines: [{ type: "EARNING", code: "BASIC", name: "Basic", amount: 100000 }], locations: [],
      },
    });
  }
  return { t, prep, submitter2, approver, locker, releaser, run };
}

describe("the history of a payroll's statuses", () => {
  it("records each change, in order, with who made it, and the reason when a payroll is sent back", async () => {
    const w = await world();
    await submitForApproval(w.prep, w.run.id);
    await returnRun(w.approver, w.run.id, "Two guards are missing their overtime");
    await submitForApproval(w.submitter2, w.run.id);
    await approveRun(w.approver, w.run.id);
    await lockRun(w.locker, w.run.id);
    const batches = await createPaymentBatches(w.releaser, w.run.id);
    for (const b of batches) await markBatchPaid(w.releaser, b.id);

    const events = await listRunStatusEvents(w.locker, w.run.id);
    expect(events.map((e) => [e.fromStatus, e.toStatus, e.byUserId])).toEqual([
      ["CALCULATED", "PENDING_APPROVAL", w.prep.userId],
      ["PENDING_APPROVAL", "CALCULATED", w.approver.userId],
      ["CALCULATED", "PENDING_APPROVAL", w.submitter2.userId],
      ["PENDING_APPROVAL", "APPROVED", w.approver.userId],
      ["APPROVED", "LOCKED", w.locker.userId],
      ["LOCKED", "PAID", w.releaser.userId],
    ]);
    expect(events.every((e) => e.byName.length > 0 && e.createdAt instanceof Date)).toBe(true);
    expect(events[1].reason).toBe("Two guards are missing their overtime");
    expect(events[0].reason).toBeNull();
  }, 120_000);

  it("stores who released each payment: user id, the name as it was, and the time", async () => {
    const w = await world();
    await submitForApproval(w.prep, w.run.id);
    await approveRun(w.approver, w.run.id);
    await lockRun(w.locker, w.run.id);
    const [batch] = await createPaymentBatches(w.releaser, w.run.id);
    const before = await db.paymentBatch.findUniqueOrThrow({ where: { id: batch.id } });
    expect([before.paidBy, before.paidByUserId, before.paidAt]).toEqual([null, null, null]);
    await markBatchPaid(w.releaser, batch.id);
    const after = await db.paymentBatch.findUniqueOrThrow({ where: { id: batch.id } });
    expect(after.paidByUserId).toBe(w.releaser.userId);
    expect(after.paidBy).toBe(w.releaser.name);
    expect(after.paidAt).toBeInstanceOf(Date);
    // a name that changes later does not rewrite who released it
    await db.user.update({ where: { id: w.releaser.userId }, data: { name: "Renamed Person" } }).catch(() => undefined);
    expect((await db.paymentBatch.findUniqueOrThrow({ where: { id: batch.id } })).paidBy).toBe(w.releaser.name);
  }, 120_000);

  it("cannot be changed or removed, whoever is connected to the database", async () => {
    const w = await world();
    await submitForApproval(w.prep, w.run.id);
    const [e] = await listRunStatusEvents(w.locker, w.run.id);
    await expect(db.$executeRawUnsafe(`UPDATE "RunStatusEvent" SET "byName" = 'Someone else' WHERE id = '${e.id}'`)).rejects.toThrow(/cannot be changed or removed/);
    await expect(db.$executeRawUnsafe(`DELETE FROM "RunStatusEvent" WHERE id = '${e.id}'`)).rejects.toThrow(/cannot be changed or removed/);
    expect(await db.runStatusEvent.count({ where: { runId: w.run.id } })).toBe(1);
  }, 120_000);

  it("is private to the company: another company cannot read it", async () => {
    const a = await world();
    const b = await world();
    await submitForApproval(a.prep, a.run.id);
    await expect(listRunStatusEvents(b.locker, a.run.id)).rejects.toThrow(/not found/i);
    expect(await listRunStatusEvents(a.locker, a.run.id)).toHaveLength(1);
    expect(await listRunStatusEvents(b.locker, b.run.id)).toHaveLength(0);
  }, 120_000);

  it("is read only by people who may see payroll", async () => {
    const w = await world();
    await submitForApproval(w.prep, w.run.id);
    await expect(listRunStatusEvents(w.t.ctx("EMPLOYEE", null, 1), w.run.id)).rejects.toThrow(/permission/i);
  }, 120_000);
});
