import { subKobo, type Kobo } from "@/lib/money-exact";

/**
 * The three-way tie-out of a payroll: the net pay on the payslips, the net salaries payable posted to the ledger, and the net pay in the bank payments must
 * be EQUAL TO THE KOBO. All three are whole kobo (money-exact.ts), so there is no tolerance and no rounding: a single kobo out is a difference.
 *
 * A figure that does not exist yet (no journal posted, no payment batch made) is MISSING, not zero: the tie-out cannot agree while any figure is missing,
 * and the missing figure is not reported as a difference of the whole amount.
 */
export type TieOutFigures = { payslips: Kobo; ledger: Kobo | null; bank: Kobo | null };
export type TieOutDifference = { between: "payslips and ledger" | "payslips and bank" | "ledger and bank"; amount: number };
export type TieOutResult = { agrees: boolean; missing: Array<"ledger" | "bank">; differences: TieOutDifference[] };

export function compareTieOut(f: TieOutFigures): TieOutResult {
  const missing: Array<"ledger" | "bank"> = [];
  if (f.ledger === null) missing.push("ledger");
  if (f.bank === null) missing.push("bank");
  const differences: TieOutDifference[] = [];
  // amount = the first named figure minus the second, in kobo
  if (f.ledger !== null && f.payslips !== f.ledger) differences.push({ between: "payslips and ledger", amount: subKobo(f.payslips, f.ledger) });
  if (f.bank !== null && f.payslips !== f.bank) differences.push({ between: "payslips and bank", amount: subKobo(f.payslips, f.bank) });
  if (f.ledger !== null && f.bank !== null && f.ledger !== f.bank) differences.push({ between: "ledger and bank", amount: subKobo(f.ledger, f.bank) });
  return { agrees: missing.length === 0 && differences.length === 0, missing, differences };
}
