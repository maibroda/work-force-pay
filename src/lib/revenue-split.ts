import { type Kobo, addKobo, asKobo, roundRatio, subKobo, sumKobo } from "@/lib/money-exact";

/**
 * Recognised, invoiced and collected revenue (G7 of the core workflow audit, decision D6). Pure: no database, no framework. Whole kobo throughout (lib/money-exact.ts).
 *
 * What each figure means (the founder's definition, 2026-12-04):
 *   service value = the value of service delivered in the month: verified deployed days x the contract rate in force, net of VAT. It is what a locked or paid payroll bills the client.
 *   recognised    = service value + credit notes (negative) + debit notes (positive), in the month the note is issued.
 *   invoiced      = invoices posted in the month, net of VAT, + the same credit and debit notes.
 *   unbilled      = service value - invoices net of VAT. Credit and debit notes are in both recognised and invoiced, so they cancel here.
 *   collected     = cash received and applied to invoices in the month. Tax the client withheld is a tax credit on the receivable, not cash and not a cut in revenue, so it is shown
 *                   beside the cash (with any deduction the client applied) as "settled otherwise", never added to collected.
 *   collection ratio (G10, option A) = settled in the month (cash + tax withheld + client deductions) / invoices posted in the month with VAT, as hundredths of a percent (7256 is 72.56%),
 *                   rounded half up once. It is not matched invoice by invoice, so a month that collects earlier invoices can pass 100%. Credit and debit notes are not in it. Nothing
 *                   invoiced that month gives null (not zero). The cash ratio is the same with cash alone.
 * Totals ADD the parts and work the figures again from the sums (a ratio is never an average of monthly ratios).
 */
export interface RevenueParts {
  /** What locked or paid payrolls billed for the month, net of VAT. */
  serviceValue: Kobo;
  /** Invoices posted in the month (not draft, submitted or cancelled), before VAT. */
  invoicedNet: Kobo;
  invoicedVat: Kobo;
  /** Approved credit notes issued in the month, before VAT, as a positive amount (it is taken off). */
  creditNotesNet: Kobo;
  /** Approved debit notes issued in the month, before VAT. */
  debitNotesNet: Kobo;
  /** Cash applied to invoices in the month. */
  cash: Kobo;
  /** Tax the client withheld, applied to invoices in the month. */
  whtApplied: Kobo;
  /** Deductions the client applied instead of paying in full, recorded in the month. */
  deductions: Kobo;
}

export interface RevenueLine extends RevenueParts {
  recognised: Kobo;
  invoiced: Kobo;
  invoicedWithVat: Kobo;
  unbilled: Kobo;
  collected: Kobo;
  settledOtherwise: Kobo;
  settledTotal: Kobo;
  /** Hundredths of a percent; null when nothing was invoiced. */
  collectionRatioHundredths: number | null;
  cashRatioHundredths: number | null;
}

const ZERO = asKobo(0);

export const zeroParts = (): RevenueParts => ({ serviceValue: ZERO, invoicedNet: ZERO, invoicedVat: ZERO, creditNotesNet: ZERO, debitNotesNet: ZERO, cash: ZERO, whtApplied: ZERO, deductions: ZERO });

/** A part as hundredths of a percent of a whole, rounded half up once. Null when the whole is not above zero. */
function ratioHundredths(part: Kobo, whole: Kobo): number | null {
  if (whole <= 0) return null;
  return roundRatio(BigInt(part) * 10_000n, BigInt(whole));
}

export function revenueLine(p: RevenueParts): RevenueLine {
  const notes = subKobo(p.debitNotesNet, p.creditNotesNet);
  const settledOtherwise = sumKobo([p.whtApplied, p.deductions]);
  const invoicedWithVat = addKobo(p.invoicedNet, p.invoicedVat);
  const settledTotal = addKobo(p.cash, settledOtherwise);
  return {
    ...p,
    recognised: addKobo(p.serviceValue, notes),
    invoiced: addKobo(p.invoicedNet, notes),
    invoicedWithVat,
    unbilled: subKobo(p.serviceValue, p.invoicedNet),
    collected: p.cash,
    settledOtherwise,
    settledTotal,
    collectionRatioHundredths: ratioHundredths(settledTotal, invoicedWithVat),
    cashRatioHundredths: ratioHundredths(p.cash, invoicedWithVat),
  };
}

export function addRevenueLines(lines: readonly RevenueLine[]): RevenueLine {
  const s = (f: keyof RevenueParts) => sumKobo(lines.map((l) => l[f]));
  return revenueLine({ serviceValue: s("serviceValue"), invoicedNet: s("invoicedNet"), invoicedVat: s("invoicedVat"), creditNotesNet: s("creditNotesNet"), debitNotesNet: s("debitNotesNet"), cash: s("cash"), whtApplied: s("whtApplied"), deductions: s("deductions") });
}

/** The unbilled amount running up month by month (a month invoiced late clears an earlier month). It starts from nothing at the first month shown. */
export function cumulativeUnbilled(months: readonly RevenueLine[]): Kobo[] {
  let run: Kobo = ZERO;
  return months.map((l) => (run = addKobo(run, l.unbilled)));
}
