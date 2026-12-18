import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { createPaymentBatches } from "@/server/services/payments";
import { paymentFilePreview } from "@/server/services/payment-file";
import { isolatedOrg } from "../helpers";

/**
 * docs/plans/unordered-reads-fixes.md, part C (the founder's answer 4): the service keeps one default paying bank, but the database does not forbid two. If two defaults exist, the OLDEST is used, the
 * same one every time, not whichever the database returns first. Here the bank created second is made the older one, so the database's natural order and the rule disagree. Invented data only.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("two default paying banks", () => {
  it("payments are fixed to the oldest default, and the file preview names the same one", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN", null, 1);
    const fin = t.ctx("FINANCE", null, 1);
    const mk = (name: string, createdAt: string) => db.payingBank.create({ data: { organizationId: t.org.id, name, isDefault: true, createdBy: "Test", createdAt: new Date(createdAt) } });
    const newer = await mk("Newer Default Bank", "2026-06-01T10:00:00Z"); // created first, so the database's natural order puts it first
    const older = await mk("Older Default Bank", "2026-01-01T10:00:00Z"); // created second, but the older: the one that must be used
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "October 2026", year: 2026, month: 10, startDate: d("2026-10-01"), endDate: d("2026-10-31") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "LOCKED" } });
    const e = await createEmployee(hr, { firstName: "Staff", lastName: "Number1", employmentDate: "2025-01-01", categoryId: t.guardId });
    await db.payrollRecord.create({
      data: {
        organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: "Staff Number1", categoryName: "Security Guard",
        bankName: "GTBank", accountNumber: "0123456789", accountName: "STAFF NUMBER1",
        basisDays: 30, daysWorked: 30, monthlyGross: 100000, earnedGross: 100000, totalEarnings: 100000, pensionBase: 0, employeePension: 0, employerPension: 0,
        taxableIncome: 100000, paye: 0, totalDeductions: 0, netPay: 100000, employerCost: 100000, taxRuleVersion: "test", lines: [], locations: [],
      },
    });
    await createPaymentBatches(fin, run.id);
    const txns = await db.paymentTransaction.findMany({ where: { organizationId: t.org.id, batch: { runId: run.id } }, select: { payingBankId: true } });
    expect(txns).toHaveLength(1);
    expect(txns[0].payingBankId).toBe(older.id);
    expect(txns[0].payingBankId).not.toBe(newer.id);
    const preview = await paymentFilePreview(fin, run.id);
    expect(JSON.stringify(preview)).not.toContain(newer.id);
  }, 90_000);
});
