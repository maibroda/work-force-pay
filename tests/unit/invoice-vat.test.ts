import { describe, expect, it } from "vitest";
import { INVOICE_VALUE_LABEL, TOTAL_DUE_LABEL, vatLineLabel, vatOnIndirectOnlyOf } from "@/lib/invoice-vat";

const contract = (vatBase: string) => ({ contract: "C", source: "RULE", directPct: 90, indirectPct: 10, vatBase, whtBase: "FULL", vat: { code: "VAT-STD", ratePct: 7.5, source: "RULE" }, wht: { code: null, ratePct: 0, source: "NONE" } });

describe("VAT on the indirect charge: which invoices say so", () => {
  it("an invoice from before billing rules (nothing recorded), or with no tax basis at all, is described as VAT on the indirect charge, the long-standing default", () => {
    expect(vatOnIndirectOnlyOf(null)).toBe(true);
    expect(vatOnIndirectOnlyOf({})).toBe(true);
    expect(vatOnIndirectOnlyOf({ contracts: [] })).toBe(true);
  });

  it("when every contract on the invoice charges VAT on the indirect charge, the invoice says so", () => {
    expect(vatOnIndirectOnlyOf({ contracts: [contract("INDIRECT")] })).toBe(true);
    expect(vatOnIndirectOnlyOf({ contracts: [contract("INDIRECT"), contract("INDIRECT")] })).toBe(true);
  });

  it("when any contract charges VAT on something else, or the contracts differ, the invoice does NOT claim VAT is on the indirect charge alone", () => {
    expect(vatOnIndirectOnlyOf({ contracts: [contract("FULL")] })).toBe(false);
    expect(vatOnIndirectOnlyOf({ contracts: [contract("INDIRECT"), contract("FULL")] })).toBe(false);
  });
});

describe("the VAT line on a client invoice", () => {
  it("names Value Added Tax, its rate, and the indirect charge it is worked on", () => {
    expect(vatLineLabel({ vatPct: 7.5, vatOnIndirectOnly: true })).toBe("VAT (Value Added Tax) 7.5% on the indirect charge");
  });

  it("does not say 'on the indirect charge' when the invoice's VAT is not on the indirect charge alone", () => {
    expect(vatLineLabel({ vatPct: 7.5, vatOnIndirectOnly: false })).toBe("VAT (Value Added Tax) 7.5%");
  });

  it("is still there, saying VAT is not charged, when the rate is 0, so the provision is always visible", () => {
    expect(vatLineLabel({ vatPct: 0, vatOnIndirectOnly: true })).toBe("VAT (Value Added Tax): not charged on this invoice");
    expect(vatLineLabel({ vatPct: 0, vatOnIndirectOnly: false })).toBe("VAT (Value Added Tax): not charged on this invoice");
  });

  it("the totals read invoice value, then VAT added, then total due, before the balance due", () => {
    expect(INVOICE_VALUE_LABEL).toBe("Invoice value (before VAT)");
    expect(TOTAL_DUE_LABEL).toBe("Total due (invoice value plus VAT)");
  });
});
