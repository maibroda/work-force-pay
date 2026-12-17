/**
 * How a client invoice words its VAT (Value Added Tax) and totals. Display only: no amount is calculated here. The VAT itself is worked out by the
 * billing rules (default: on the indirect charge only) and stored on the invoice; the total due is the stored total, which is the invoice value plus VAT.
 */
export const INVOICE_VALUE_LABEL = "Invoice value (before VAT)";
export const TOTAL_DUE_LABEL = "Total due (invoice value plus VAT)";

type TaxBasisLike = { contracts?: { vatBase: string }[] } | null | undefined;

/**
 * Whether every contract on the invoice charges VAT on the indirect charge alone (the default rule), so the invoice may say so. An invoice from before
 * billing rules, with nothing recorded, is described the same way.
 */
export function vatOnIndirectOnlyOf(taxBasis: TaxBasisLike): boolean {
  const contracts = taxBasis?.contracts ?? [];
  const bases = [...new Set(contracts.map((c) => c.vatBase))];
  return !contracts.length || (bases.length === 1 && bases[0] === "INDIRECT");
}

/** The wording of the VAT line. The line is always shown, so an invoice without VAT says so instead of leaving the line out. */
export function vatLineLabel(i: { vatPct: number; vatOnIndirectOnly: boolean }): string {
  if (!(i.vatPct > 0)) return "VAT (Value Added Tax): not charged on this invoice";
  return `VAT (Value Added Tax) ${i.vatPct}%${i.vatOnIndirectOnly ? " on the indirect charge" : ""}`;
}
