import { describe, expect, it } from "vitest";
import { approveRun, lockRun, overrideIssue, runPayroll, submitForApproval } from "@/server/services/payroll";
import { createPaymentBatches, markBatchPaid } from "@/server/services/payments";
import { approveOtherEarning, createOtherEarning } from "@/server/services/inputs";
import { isolatedOrg } from "../helpers";

/**
 * Payroll controls phase 2, piece P2 (decision D1, 2026-12-11): the server refuses the Platform Administrator on every routine payroll transaction, on a company it is not part of
 * as well as on one it reaches. The refusal comes before anything is read, so a made-up id gives the permission message, not "not found". The same calls by the company's own
 * payroll roles get past the permission check (they fail later, on the made-up id).
 */
const NOPE = /permission/i;
const ID = "does-not-exist";

describe("the Platform Administrator is refused every routine payroll transaction", () => {
  it("cannot calculate, submit, approve, lock, pay, enter inputs, approve inputs or override a validation issue", async () => {
    const t = await isolatedOrg();
    const platform = t.ctx("SUPER_ADMIN", null, 1);
    await expect(runPayroll(platform, ID)).rejects.toThrow(NOPE);
    await expect(submitForApproval(platform, ID)).rejects.toThrow(NOPE);
    await expect(approveRun(platform, ID)).rejects.toThrow(NOPE);
    await expect(lockRun(platform, ID)).rejects.toThrow(NOPE);
    await expect(createPaymentBatches(platform, ID)).rejects.toThrow(NOPE);
    await expect(markBatchPaid(platform, ID)).rejects.toThrow(NOPE);
    await expect(createOtherEarning(platform, { employeeId: ID, periodId: ID, name: "x", amount: 1, reason: "test reason" } as never)).rejects.toThrow(NOPE);
    await expect(approveOtherEarning(platform, ID)).rejects.toThrow(NOPE);
    await expect(overrideIssue(platform, ID, "A documented reason for the override")).rejects.toThrow(NOPE);
  }, 120_000);

  it("is not refused for want of permission when it is a company role that does the same", async () => {
    const t = await isolatedOrg();
    await expect(runPayroll(t.ctx("PAYROLL_ADMIN", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(approveRun(t.ctx("FINANCE", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(lockRun(t.ctx("COMPANY_ADMIN", null, 1), ID)).rejects.not.toThrow(NOPE);
    await expect(createPaymentBatches(t.ctx("FINANCE", null, 1), ID)).rejects.not.toThrow(NOPE);
  }, 120_000);
});
