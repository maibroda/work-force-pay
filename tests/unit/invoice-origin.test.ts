import { describe, expect, it } from "vitest";
import { billingPeriodLabel, invoiceOriginText, type InvoiceOriginInput } from "@/lib/invoice-origin";

const base: InvoiceOriginInput = { source: "PAYROLL_RUN", billingMonth: null, period: { name: "Aug 2026" }, run: { type: "REGULAR", runNumber: 1 } };
const month = (s: string) => new Date(`${s}T00:00:00Z`);

describe("where an invoice came from", () => {
  it("a payroll invoice names its period and its run, exactly as before", () => {
    expect(billingPeriodLabel(base)).toBe("Aug 2026");
    expect(invoiceOriginText(base)).toBe("Generated from regular payroll run #1 for Aug 2026.");
  });

  it("a supplementary payroll run says so", () => {
    expect(invoiceOriginText({ ...base, run: { type: "SUPPLEMENTARY", runNumber: 2 } })).toBe("Generated from supplementary payroll run #2 for Aug 2026.");
  });

  it("an attendance invoice names the month it bills, from the first day of that month", () => {
    const a: InvoiceOriginInput = { source: "ATTENDANCE", billingMonth: month("2026-10-01"), period: null, run: null };
    expect(billingPeriodLabel(a)).toBe("October 2026");
    expect(invoiceOriginText(a)).toBe("Made from locked attendance for October 2026.");
  });

  it("a manual invoice says it is not from a payroll run, with or without a month", () => {
    const withMonth: InvoiceOriginInput = { source: "MANUAL", billingMonth: month("2026-12-01"), period: null, run: null };
    expect(billingPeriodLabel(withMonth)).toBe("December 2026");
    expect(invoiceOriginText(withMonth)).toBe("A manual invoice, not from a payroll run.");
    const none: InvoiceOriginInput = { source: "MANUAL", billingMonth: null, period: null, run: null };
    expect(billingPeriodLabel(none)).toBe("No billing period");
    expect(invoiceOriginText(none)).toBe("A manual invoice, not from a payroll run.");
  });

  it("the month is read in UTC, so a month's first day never shows as the month before", () => {
    expect(billingPeriodLabel({ source: "MANUAL", billingMonth: month("2027-01-01"), period: null, run: null })).toBe("January 2027");
  });

  it("a payroll invoice whose run or period is somehow missing is described, not crashed on", () => {
    const odd: InvoiceOriginInput = { source: "PAYROLL_RUN", billingMonth: null, period: null, run: null };
    expect(billingPeriodLabel(odd)).toBe("No billing period");
    expect(invoiceOriginText(odd)).toBe("Generated from a payroll run (details not available).");
  });
});
