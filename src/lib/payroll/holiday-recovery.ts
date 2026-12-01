/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): how much of an overpayment of holiday pay ONE payroll may recover from a person's pay.
 * A pure function of whole kobo (no database, no floating point); nothing in the pay run calls it yet (piece C2 does, behind a company switch that is OFF by default).
 *
 * A payroll takes the SMALLEST of three figures:
 *   1. what is still owed (the balance);
 *   2. the room under the CAP: the cap is the cap percentage (the payroll rule's 33.33%) of the payroll's total earnings, rounded half up to the kobo once, LESS the other deductions already in that payroll. That is the same measure
 *      as the existing validation warning (other deductions as a share of earnings), now enforced for this recovery only;
 *   3. the room that keeps NET PAY at zero or above: total earnings less PAYE, pension and NHF (`statutoryKobo`) and less the other deductions.
 * Neither room is ever negative. What is not taken stays owed for the next payroll. `limitedBy` says which limit applied (the cap wins a tie), so the payslip and the finding can say why a cut was smaller than the balance.
 */
import { MoneyError, mulPct, pctToRate, subKobo, sumKobo, type Kobo } from "@/lib/money-exact";

export interface RecoveryInput {
  /** The balance still owed, in whole kobo (zero or more). */
  owedKobo: Kobo;
  /** The payroll's total earnings (gross, before any deduction). */
  totalEarningsKobo: Kobo;
  /** The cap as a percentage of total earnings, from 0 to 100 (the payroll rule's `maxDeductionPctOfGross`), as text or a number. */
  capPct: string | number;
  /** The deductions already in the payroll other than this recovery and other than PAYE, pension and NHF. */
  otherDeductionsKobo: Kobo;
  /** PAYE, the employee's pension and NHF in the payroll. */
  statutoryKobo: Kobo;
}

export interface RecoveryTake {
  takenKobo: Kobo;
  remainingKobo: Kobo;
  /** The cap in kobo (the percentage of total earnings, rounded half up once). */
  capKobo: Kobo;
  /** The cap less the other deductions, never below zero. */
  capRoomKobo: Kobo;
  /** Total earnings less PAYE, pension, NHF and the other deductions, never below zero. */
  netRoomKobo: Kobo;
  /** NONE: all that was owed fits. CAP or NET_PAY: that limit made the cut smaller than the balance (the cap wins a tie). */
  limitedBy: "NONE" | "CAP" | "NET_PAY";
}

const ZERO = 0 as Kobo;
const atLeastZero = (k: Kobo): Kobo => (k > 0 ? k : ZERO);

function checkKobo(value: Kobo, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new MoneyError(`${what} must be a whole number of kobo, zero or more.`);
}

export function recoveryTake(input: RecoveryInput): RecoveryTake {
  checkKobo(input.owedKobo, "The amount still owed");
  checkKobo(input.totalEarningsKobo, "The total earnings");
  checkKobo(input.otherDeductionsKobo, "The other deductions");
  checkKobo(input.statutoryKobo, "PAYE, pension and NHF");
  const rate = pctToRate(input.capPct); // text of at most four decimals, never negative
  if (Number(rate) > Number(pctToRate("100"))) throw new MoneyError("The cap must be from 0 to 100 percent.");
  const capKobo = mulPct(input.totalEarningsKobo, rate);
  const capRoomKobo = atLeastZero(subKobo(capKobo, input.otherDeductionsKobo));
  const netRoomKobo = atLeastZero(subKobo(input.totalEarningsKobo, sumKobo([input.statutoryKobo, input.otherDeductionsKobo])));
  const takenKobo = Math.min(input.owedKobo, capRoomKobo, netRoomKobo) as Kobo;
  const remainingKobo = subKobo(input.owedKobo, takenKobo);
  const limitedBy = takenKobo === input.owedKobo ? "NONE" : capRoomKobo <= netRoomKobo ? "CAP" : "NET_PAY";
  return { takenKobo, remainingKobo, capKobo, capRoomKobo, netRoomKobo, limitedBy };
}

export interface RecoveryItem {
  id: string;
  /** The balance still owed on this adjustment, in whole kobo. */
  balanceKobo: Kobo;
}

export interface PlannedCut extends RecoveryTake {
  id: string;
  /** The balance owed before this payroll's cut. */
  balanceKobo: Kobo;
}

/**
 * Piece C2: one person's overpayments share ONE payroll's room. They are taken in the order given (the pay run gives the oldest holiday first); each takes what it can under the cap and net pay, and the next one sees the earlier cuts as
 * deductions already in the payroll, so together they never pass the cap. Every item is reported, with nothing taken when no room is left.
 */
export function planRecovery(input: { items: readonly RecoveryItem[]; totalEarningsKobo: Kobo; capPct: string | number; otherDeductionsKobo: Kobo; statutoryKobo: Kobo }): PlannedCut[] {
  const cuts: PlannedCut[] = [];
  let other = input.otherDeductionsKobo;
  for (const item of input.items) {
    const r = recoveryTake({ owedKobo: item.balanceKobo, totalEarningsKobo: input.totalEarningsKobo, capPct: input.capPct, otherDeductionsKobo: other, statutoryKobo: input.statutoryKobo });
    cuts.push({ ...r, id: item.id, balanceKobo: item.balanceKobo });
    other = sumKobo([other, r.takenKobo]);
  }
  return cuts;
}
