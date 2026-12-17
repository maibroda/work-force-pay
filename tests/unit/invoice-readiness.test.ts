import { describe, expect, it } from "vitest";
import { classifyRefusal, readinessHeadline, readinessState, type Reason } from "@/lib/invoice-readiness";

/** INVOICE READINESS (docs/plans/phase-e-invoicing.md, E2): the pure parts. Invented wording only. */

describe("what a refusal from Generate or posting stands for", () => {
  it("knows a missing tax rate or code, and points at Tax codes & rates", () => {
    for (const m of [
      "No VAT rate is in force on 2026-08-31 for VAT-STD. Approve a rate that starts on or before that date (Accounting > Tax codes & rates).",
      "No withholding tax rate is in force on 2026-08-31 for WHT-SERV. Approve a rate.",
      "The tax code named by the billing rule is missing or inactive.",
    ])
      expect(classifyRefusal(m)).toMatchObject({ kind: "TAX_RATE", fixHref: "/accounting/tax-codes" });
  });

  it("knows a closed accounting period or financial year, and points at Accounting periods", () => {
    for (const m of [
      "August 2026 is closed. Posting needs it reopened, with a reason, by someone authorised.",
      "August 2026 is soft closed: only finance staff with the close permission can still post into it.",
      "August 2026 is locked and cannot be posted to or reopened.",
      "No accounting period covers 2026-08-31.",
      "FY2026 has been closed, so nothing more can be posted to income or expense accounts dated in it.",
    ])
      expect(classifyRefusal(m)).toMatchObject({ kind: "PERIOD", fixHref: "/accounting/periods" });
  });

  it("knows a ledger account problem, and points at the chart of accounts", () => {
    for (const m of ["GL account 1200 Accounts receivable is inactive and cannot be posted to.", "GL account 4000 is missing from the chart of accounts."]) expect(classifyRefusal(m)).toMatchObject({ kind: "LEDGER", fixHref: "/accounting/accounts" });
  });

  it("knows nothing is billable, and treats it as not a fault", () => {
    expect(classifyRefusal("No billable client charges on this payroll run.")).toMatchObject({ kind: "NOTHING_TO_BILL" });
  });

  it("keeps any other refusal as it is, pointing at the invoices page", () => {
    expect(classifyRefusal("Something nobody has seen before.")).toMatchObject({ kind: "OTHER", fixHref: "/finance/invoices" });
  });
});

const reason = (kind: Reason["kind"]): Reason => ({ key: kind, kind, text: "t", fixHref: "/x", fixLabel: "Open" });

describe("the state of a payroll", () => {
  it("is ready with no reasons, blocked with any, and nothing to bill when only that was found", () => {
    expect(readinessState([])).toBe("READY");
    expect(readinessState([reason("TAX_RATE")])).toBe("BLOCKED");
    expect(readinessState([reason("PERIOD"), reason("LEDGER")])).toBe("BLOCKED");
    expect(readinessState([reason("NOTHING_TO_BILL")])).toBe("NOTHING_TO_BILL");
    expect(readinessState([reason("NOTHING_TO_BILL"), reason("TAX_RATE")])).toBe("BLOCKED");
  });
});

describe("the words", () => {
  it("says how many payrolls are ready, blocked, or have nothing to bill", () => {
    expect(readinessHeadline({ READY: 0, BLOCKED: 0, NOTHING_TO_BILL: 0 })).toBe("No locked payroll is waiting to be invoiced.");
    expect(readinessHeadline({ READY: 1, BLOCKED: 0, NOTHING_TO_BILL: 0 })).toBe("1 payroll is ready to invoice.");
    expect(readinessHeadline({ READY: 2, BLOCKED: 1, NOTHING_TO_BILL: 0 })).toBe("2 payrolls are ready to invoice. 1 cannot be invoiced yet.");
    expect(readinessHeadline({ READY: 0, BLOCKED: 2, NOTHING_TO_BILL: 1 })).toBe("2 payrolls cannot be invoiced yet. 1 has nothing to bill.");
    expect(readinessHeadline({ READY: 0, BLOCKED: 0, NOTHING_TO_BILL: 3 })).toBe("3 payrolls have nothing to bill.");
  });
});
