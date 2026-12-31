import { describe, expect, it } from "vitest";
import { approveRun, lockRun, overrideIssue, runPayroll, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { approveOtherEarning, createOtherEarning } from "@/server/services/inputs";
import { isolatedOrg } from "../helpers";

/**
 * Payroll controls phase 2, piece P2, as changed by the founder's decision of 2026-12-31: the Platform Administrator is no longer refused the routine payroll transactions (decision D1 of
 * 2026-12-11 had refused them). Its calls get past the permission check and fail later, on the made-up id, as the company's own payroll roles' calls do.
 */
const NOPE = /permission/i;
const ID = "does-not-exist";

describe("the Platform Administrator holds the routine payroll transactions", () => {
  it("is not refused for want of permission: calculate, submit, approve, lock, pay, enter inputs, approve inputs, override a validation issue", async () => {
    const t = await isolatedOrg();
    const platform = t.ctx("SUPER_ADMIN", null, 1);
    await expect(runPayroll(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(submitForApproval(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(approveRun(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(lockRun(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(createPaymentBatches(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(markBatchPaid(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(createOtherEarning(platform, { employeeId: ID, periodId: ID, name: "x", amount: 1, reason: "test reason" } as never)).rejects.not.toThrow(NOPE);
    await expect(approveOtherEarning(platform, ID)).rejects.not.toThrow(NOPE);
    await expect(overrideIssue(platform, ID, "A documented reason for the override")).rejects.not.toThrow(NOPE);
  }, 120_000);

  it("is not refused for want of permission when it is a company role that does the same", async () => {
    const t = await isolatedOrg();
    await expect(runPayroll(t.ctx("PAYROLL_ADMIN", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(approveRun(t.ctx("FINANCE", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(lockRun(t.ctx("COMPANY_ADMIN", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(createPaymentBatches(t.ctx("FINANCE", null, 1), ID)).rejects.not.toThrow(NOPE);
  }, 120_000);
});
