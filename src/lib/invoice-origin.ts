/** Where a client invoice came from, in words for the screens (E3a). Pure: no database. */
export type InvoiceOriginInput = {
  source: "PAYROLL_RUN" | "ATTENDANCE" | "MANUAL";
  billingMonth: Date | null;
  period: { name: string } | null;
  run: { type: string; runNumber: number } | null;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthText = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; // UTC, so the first day of a month never reads as the month before

/** The billing period shown in lists and on the invoice: the payroll period's name, else the month billed, else a plain "No billing period". */
export function billingPeriodLabel(inv: InvoiceOriginInput): string {
  if (inv.period) return inv.period.name;
  if (inv.billingMonth) return monthText(inv.billingMonth);
  return "No billing period";
}

/** One sentence saying how the invoice was made. */
export function invoiceOriginText(inv: InvoiceOriginInput): string {
  if (inv.source === "ATTENDANCE") return `Made from locked attendance for ${inv.billingMonth ? monthText(inv.billingMonth) : "a month"}.`;
  if (inv.source === "MANUAL") return "A manual invoice, not from a payroll run.";
  if (!inv.run || !inv.period) return "Generated from a payroll run (details not available).";
  return `Generated from ${inv.run.type === "SUPPLEMENTARY" ? "supplementary" : "regular"} payroll run #${inv.run.runNumber} for ${inv.period.name}.`;
}
