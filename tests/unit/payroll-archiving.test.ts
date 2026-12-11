import { describe, expect, it } from "vitest";
import { closeBlockers } from "@/lib/period-close";
import { archiveVerdict, isReconciledOrWaived, payrollCloseChecks, type ArchiveFacts } from "@/lib/payroll/archiving";

const ok: ArchiveFacts = { status: "RECONCILED", paymentState: "PAID", waiverApproved: false, openCriticalFindings: 0 };

describe("which payrolls are archived when the period closes", () => {
  it("archives a reconciled, paid payroll", () => {
    expect(archiveVerdict(ok)).toEqual({ eligible: true });
  });
  it("archives a posted payroll that is waived (a waiver never made it Reconciled), once its payment is complete", () => {
    expect(archiveVerdict({ ...ok, status: "LOCKED", waiverApproved: true })).toEqual({ eligible: true });
    expect(archiveVerdict({ ...ok, status: "PAID", waiverApproved: true })).toEqual({ eligible: true });
  });
  it("leaves a posted payroll that is neither reconciled nor waived, and says why", () => {
    for (const status of ["LOCKED", "PAID"]) {
      const v = archiveVerdict({ ...ok, status, waiverApproved: false });
      expect(v.eligible).toBe(false);
      expect(v).toMatchObject({ reason: expect.stringMatching(/neither reconciled nor covered by an approved waiver/i) });
    }
  });
  it("leaves a payroll whose payment is not complete, whatever its state, and says how far it got", () => {
    for (const [state, words] of [["UNPAID", /not yet paid/], ["PROCESSING", /file sent/], ["PARTIALLY_PAID", /partly paid/], ["FAILED", /failed/]] as const) {
      const v = archiveVerdict({ ...ok, paymentState: state });
      expect(v.eligible).toBe(false);
      expect(v).toMatchObject({ reason: expect.stringMatching(words) });
    }
  });
  it("leaves a payroll with a critical finding open, even when reconciled and paid", () => {
    const v = archiveVerdict({ ...ok, openCriticalFindings: 2 });
    expect(v).toMatchObject({ eligible: false, reason: expect.stringMatching(/2 critical findings are still open/i) });
    expect(archiveVerdict({ ...ok, openCriticalFindings: 1 })).toMatchObject({ reason: expect.stringMatching(/1 critical finding is still open/i) });
  });
  it("never archives a payroll that is not posted, is superseded or is already archived", () => {
    for (const status of ["DRAFT", "CALCULATED", "REVIEWED", "PENDING_APPROVAL", "APPROVED", "SUPERSEDED"]) {
      expect(archiveVerdict({ ...ok, status, waiverApproved: true }).eligible).toBe(false);
    }
    expect(archiveVerdict({ ...ok, status: "ARCHIVED" })).toMatchObject({ eligible: false, reason: expect.stringMatching(/already archived/i) });
  });
});

describe("which posted payrolls count as settled for the period close", () => {
  it("counts a reconciled or archived payroll, or one with an approved waiver", () => {
    expect(isReconciledOrWaived("RECONCILED", false)).toBe(true);
    expect(isReconciledOrWaived("ARCHIVED", false)).toBe(true);
    expect(isReconciledOrWaived("LOCKED", true)).toBe(true);
    expect(isReconciledOrWaived("PAID", true)).toBe(true);
  });
  it("does not count a locked or paid payroll with no approved waiver", () => {
    expect(isReconciledOrWaived("LOCKED", false)).toBe(false);
    expect(isReconciledOrWaived("PAID", false)).toBe(false);
  });
});

const run = (label: string, status: string, waiverApproved = false, openCriticalFindings = 0) => ({ label, status, waiverApproved, openCriticalFindings });

describe("the payroll checks of a period close", () => {
  it("is a hard check, that stops the close, for a company with the payroll controls on", () => {
    const checks = payrollCloseChecks([run("2026-07 run 1", "LOCKED"), run("2026-07 run 2", "RECONCILED")], true);
    const rec = checks.find((c) => c.code === "PAYROLL_RECONCILED")!;
    expect(rec).toMatchObject({ kind: "HARD", status: "FAIL", count: 1 });
    expect(rec.detail).toMatch(/1 posted payroll run\(s\).*2026-07 run 1/);
    expect(closeBlockers(checks).map((c) => c.code)).toEqual(["PAYROLL_RECONCILED"]);
    expect(rec.waived).toBeUndefined(); // the one-person close waiver cannot reach a hard check
  });
  it("only informs a company with the controls off", () => {
    const checks = payrollCloseChecks([run("2026-07 run 1", "LOCKED")], false);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ kind: "ADVISORY", status: "WARN", count: 1 });
    expect(closeBlockers(checks)).toEqual([]);
  });
  it("passes when every posted payroll is reconciled or waived, and says so", () => {
    const checks = payrollCloseChecks([run("a", "RECONCILED"), run("b", "LOCKED", true), run("c", "ARCHIVED")], true);
    expect(checks.find((c) => c.code === "PAYROLL_RECONCILED")).toMatchObject({ status: "PASS", count: 0 });
    expect(closeBlockers(checks)).toEqual([]);
    expect(checks.map((c) => c.code)).toEqual(["PAYROLL_RECONCILED"]); // no finding line for a clean company
  });
  it("ignores payrolls that are not posted yet, and passes with none", () => {
    expect(closeBlockers(payrollCloseChecks([run("a", "DRAFT"), run("b", "CALCULATED"), run("c", "SUPERSEDED")], true))).toEqual([]);
    expect(payrollCloseChecks([], true).find((c) => c.code === "PAYROLL_RECONCILED")!.detail).toMatch(/no posted payroll run/i);
  });
  it("stops the close, for every company whatever the controls switch, while a critical finding is open", () => {
    for (const on of [true, false]) {
      const checks = payrollCloseChecks([run("a", "RECONCILED", false, 1)], on);
      expect(checks.find((c) => c.code === "PAYROLL_CRITICAL_FINDINGS")).toMatchObject({ kind: "HARD", status: "FAIL", count: 1 });
      expect(closeBlockers(checks).map((c) => c.code)).toEqual(["PAYROLL_CRITICAL_FINDINGS"]);
    }
  });
  it("lists at most three payrolls and counts the rest", () => {
    const rec = payrollCloseChecks(["a", "b", "c", "d", "e"].map((l) => run(l, "LOCKED")), true).find((c) => c.code === "PAYROLL_RECONCILED")!;
    expect(rec.detail).toContain("a, b, c and 2 more");
  });
});
