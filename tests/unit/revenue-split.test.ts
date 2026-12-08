import { describe, expect, it } from "vitest";
import { asKobo, koboFromNaira } from "@/lib/money-exact";
import { addRevenueLines, cumulativeUnbilled, revenueLine, zeroParts, type RevenueParts } from "@/lib/revenue-split";

/**
 * RECOGNISED, INVOICED AND COLLECTED REVENUE (G7, decision D6). Pure arithmetic in whole kobo; no database.
 *   recognised = value of service delivered in the month + credit notes - nothing else (debit notes added)
 *   invoiced   = invoices posted in the month, net of VAT, + the same credit and debit notes
 *   unbilled   = value of service delivered - invoices net of VAT   (notes are in both, so they cancel)
 *   collected  = cash received and applied; tax withheld and client deductions settle invoices but are NOT cash
 */
const n = (x: number) => koboFromNaira(x);
const parts = (p: Partial<RevenueParts>): RevenueParts => ({ ...zeroParts(), ...p });

describe("revenueLine", () => {
  it("recognised is the service delivered; invoiced is the invoices net of VAT; unbilled is the difference", () => {
    const l = revenueLine(parts({ serviceValue: n(1_000_000), invoicedNet: n(900_000), invoicedVat: n(9_000) }));
    expect(l.recognised).toBe(n(1_000_000));
    expect(l.invoiced).toBe(n(900_000));
    expect(l.invoicedWithVat).toBe(n(909_000));
    expect(l.unbilled).toBe(n(100_000));
  });

  it("a credit note lowers recognised AND invoiced in the month it is issued, so unbilled does not move", () => {
    const l = revenueLine(parts({ serviceValue: n(1_000_000), invoicedNet: n(1_000_000), creditNotesNet: n(50_000) }));
    expect(l.recognised).toBe(n(950_000));
    expect(l.invoiced).toBe(n(950_000));
    expect(l.unbilled).toBe(0);
  });

  it("a debit note raises both", () => {
    const l = revenueLine(parts({ serviceValue: n(100), invoicedNet: n(100), debitNotesNet: n(25) }));
    expect(l.recognised).toBe(n(125));
    expect(l.invoiced).toBe(n(125));
    expect(l.unbilled).toBe(0);
  });

  it("unbilled can be negative: invoiced more than the service delivered that month", () => {
    const l = revenueLine(parts({ serviceValue: n(100), invoicedNet: n(150) }));
    expect(l.unbilled).toBe(n(-50));
  });

  it("collected is cash only; tax withheld and deductions are shown as settled but are not cash", () => {
    const l = revenueLine(parts({ cash: n(700), whtApplied: n(50), deductions: n(30) }));
    expect(l.collected).toBe(n(700));
    expect(l.settledOtherwise).toBe(n(80));
    expect(l.settledTotal).toBe(n(780));
  });

  it("works to the kobo with no drift", () => {
    const l = revenueLine(parts({ serviceValue: asKobo(1), invoicedNet: asKobo(1), cash: asKobo(3) }));
    expect(l.unbilled).toBe(0);
    expect(l.collected).toBe(3);
  });
});

describe("addRevenueLines", () => {
  it("adds the parts, then works the figures from the sums", () => {
    const a = revenueLine(parts({ serviceValue: n(100), invoicedNet: n(60), cash: n(10) }));
    const b = revenueLine(parts({ serviceValue: n(50), invoicedNet: n(50), creditNotesNet: n(5), cash: n(20) }));
    const t = addRevenueLines([a, b]);
    expect(t.serviceValue).toBe(n(150));
    expect(t.invoicedNet).toBe(n(110));
    expect(t.recognised).toBe(n(145));
    expect(t.invoiced).toBe(n(105));
    expect(t.unbilled).toBe(n(40));
    expect(t.collected).toBe(n(30));
  });

  it("an empty list is all zeros", () => {
    const t = addRevenueLines([]);
    expect(t.recognised).toBe(0);
    expect(t.unbilled).toBe(0);
  });
});

describe("cumulativeUnbilled", () => {
  it("runs the month by month unbilled up, so a month invoiced late clears an earlier month", () => {
    const m1 = revenueLine(parts({ serviceValue: n(100), invoicedNet: asKobo(0) }));
    const m2 = revenueLine(parts({ serviceValue: n(100), invoicedNet: n(200) }));
    const m3 = revenueLine(parts({ serviceValue: n(100), invoicedNet: n(100) }));
    expect(cumulativeUnbilled([m1, m2, m3])).toEqual([n(100), 0, 0]);
  });
});

describe("collection ratio (G10, option A: settled in the month / invoiced with VAT in the month)", () => {
  it("is settled (cash + tax withheld + deductions) over invoiced with VAT, in hundredths of a percent", () => {
    // invoiced 1,000,000 + 75,000 VAT = 1,075,000; settled 700,000 + 50,000 + 30,000 = 780,000 -> 72.56% (72.5581...)
    const l = revenueLine(parts({ invoicedNet: n(1_000_000), invoicedVat: n(75_000), cash: n(700_000), whtApplied: n(50_000), deductions: n(30_000) }));
    expect(l.collectionRatioHundredths).toBe(7256);
    // cash alone: 700,000 / 1,075,000 = 65.116...% -> 65.12%
    expect(l.cashRatioHundredths).toBe(6512);
  });

  it("rounds half up once, and can pass 100% when earlier invoices are collected", () => {
    const l = revenueLine(parts({ invoicedNet: n(100), cash: n(150) }));
    expect(l.collectionRatioHundredths).toBe(15000);
    const half = revenueLine(parts({ invoicedNet: asKobo(20_000), cash: asKobo(1) })); // 1/20000 = 0.005% -> 0.5 hundredths -> rounds up to 1
    expect(half.collectionRatioHundredths).toBe(1);
  });

  it("is nothing, not zero, when nothing was invoiced that month", () => {
    const l = revenueLine(parts({ cash: n(100) }));
    expect(l.collectionRatioHundredths).toBeNull();
    expect(l.cashRatioHundredths).toBeNull();
  });

  it("totals work the ratio from the summed parts, never by averaging monthly ratios", () => {
    const a = revenueLine(parts({ invoicedNet: n(100), cash: n(100) })); // 100%
    const b = revenueLine(parts({ invoicedNet: n(300), cash: n(0) })); // 0%
    expect(addRevenueLines([a, b]).collectionRatioHundredths).toBe(2500); // 100 / 400, not (100% + 0%) / 2
  });
});
