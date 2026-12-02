import { describe, expect, it } from "vitest";
import { adjustmentNote } from "@/lib/payroll/holiday-adjustment-note";

/**
 * The line of words under the status of a holiday adjustment on the Public holidays page (found wrong in the walkthrough of 2026-12-02: an OVERPAYMENT that had not been recovered said "Paid by the April 2027 payroll"). A positive difference is paid
 * by the earliest open payroll after the one that paid the day; an overpayment is RECOVERED, and only when the company's recovery switch is on. The words never say "paid" for an overpayment. Everything here is invented.
 */
const base = { status: "APPROVED", netDifference: 8_000 as number | null, nextOpenPeriodName: "April 2027" as string | null, recoveryOn: false, appliedPeriodName: null as string | null };

describe("a positive difference (the person is owed more)", () => {
  it("says which payroll pays it, would pay it while it waits for review, and warns when no payroll is open after the original period", () => {
    expect(adjustmentNote(base)).toEqual({ text: "Paid by the April 2027 payroll", tone: "info" });
    expect(adjustmentNote({ ...base, status: "PROPOSED" })).toEqual({ text: "Would be paid by the April 2027 payroll", tone: "info" });
    expect(adjustmentNote({ ...base, nextOpenPeriodName: null })).toEqual({ text: "No open payroll after the original period: open the next period so it can be paid", tone: "warn" });
    expect(adjustmentNote({ ...base, status: "PROPOSED", nextOpenPeriodName: null })?.tone).toBe("warn");
  });

  it("a difference of zero is worded like a positive one (it is applied with no pay line)", () => {
    expect(adjustmentNote({ ...base, netDifference: 0 })?.text).toBe("Paid by the April 2027 payroll");
  });

  it("an applied adjustment names the payroll that paid it (not the day it was calculated), and says only that it was paid when the payroll is not known", () => {
    expect(adjustmentNote({ ...base, status: "APPLIED", appliedPeriodName: "April 2027" })).toEqual({ text: "Paid by the April 2027 payroll", tone: "info" });
    expect(adjustmentNote({ ...base, status: "APPLIED", appliedPeriodName: null })).toEqual({ text: "Paid in a payroll", tone: "info" });
  });
});

describe("an overpayment (a negative difference): recovered, never 'paid'", () => {
  const over = { ...base, netDifference: -4_000 };

  it("while recovery is switched OFF it says nothing is taken from pay, whatever the next period is", () => {
    for (const status of ["PROPOSED", "APPROVED"]) {
      expect(adjustmentNote({ ...over, status })).toEqual({ text: "Recovery is switched off: nothing is taken from pay", tone: "info" });
      expect(adjustmentNote({ ...over, status, nextOpenPeriodName: null })?.text).toBe("Recovery is switched off: nothing is taken from pay");
    }
  });

  it("with recovery ON it says which payroll starts the recovery (would start, while it waits for review), and warns when no payroll is open", () => {
    expect(adjustmentNote({ ...over, recoveryOn: true })).toEqual({ text: "Recovery starts with the April 2027 payroll", tone: "info" });
    expect(adjustmentNote({ ...over, recoveryOn: true, status: "PROPOSED" })).toEqual({ text: "Recovery would start with the April 2027 payroll", tone: "info" });
    expect(adjustmentNote({ ...over, recoveryOn: true, nextOpenPeriodName: null })).toEqual({ text: "No open payroll after the original period: open the next period so the balance can be recovered", tone: "warn" });
  });

  it("never uses the word 'paid by' for an overpayment", () => {
    for (const recoveryOn of [false, true]) for (const status of ["PROPOSED", "APPROVED"]) for (const nextOpenPeriodName of ["April 2027", null]) expect(adjustmentNote({ ...over, recoveryOn, status, nextOpenPeriodName })?.text ?? "").not.toMatch(/paid by|would be paid/i);
  });
});

describe("the other statuses have their own words on the page", () => {
  it("gives no line for a rejected, recovering, recovered or waived adjustment, nor when the difference cannot be worked out", () => {
    for (const status of ["REJECTED", "RECOVERING", "RECOVERED", "WAIVED"]) expect(adjustmentNote({ ...base, status })).toBeNull();
    expect(adjustmentNote({ ...base, netDifference: null })).toBeNull();
  });
});
