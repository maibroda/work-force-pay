/**
 * Bulk onboarding: how a gross is split into components. Pure, exact (whole kobo, no floats), with the app's one rounding rule (half up, once, per line, in
 * src/lib/money-exact.ts). The workbook has the same split as live formulas for the person filling it in; THIS is the one the server uses, so the server never
 * trusts a figure computed in the workbook. Any rounding difference goes to the remainder component (Basic), so the parts always add up to the gross to the kobo.
 */
import { MoneyError, mulPct, pctToRate, subKobo, sumKobo, type Kobo } from "../money-exact";
import { REMAINDER_COMPONENT } from "./schema";

export interface SplitPart {
  code: string;
  /** A percentage of the gross, as text or a number, at most four decimal places. */
  pct: string | number;
}
export interface SplitAmount {
  code: string;
  amount: Kobo;
}

export function splitGross(gross: Kobo, parts: readonly SplitPart[], remainder: string = REMAINDER_COMPONENT): SplitAmount[] {
  if (gross < 0) throw new MoneyError("The gross cannot be negative.");
  if (new Set(parts.map((p) => p.code)).size !== parts.length) throw new MoneyError("A component appears twice in the split.");
  const total = parts.reduce((t, p) => t + Number(pctToRate(String(p.pct))), 0);
  if (total !== 1_000_000) throw new MoneyError("The percentages must total 100.");
  if (!parts.some((p) => p.code === remainder)) throw new MoneyError(`The split needs a ${remainder} line to take the rounding difference.`);
  const others = parts.filter((p) => p.code !== remainder).map((p) => ({ code: p.code, amount: mulPct(gross, pctToRate(String(p.pct))) }));
  const rest = subKobo(gross, sumKobo(others.map((o) => o.amount)));
  // keep the order the parts came in
  return parts.map((p) => (p.code === remainder ? { code: p.code, amount: rest } : (others.find((o) => o.code === p.code) as SplitAmount)));
}

/** Second entry mode: the amounts are typed, and the gross is their exact sum. */
export function grossFromAmounts(amounts: readonly Kobo[]): Kobo {
  if (amounts.some((a) => a < 0)) throw new MoneyError("A component amount cannot be negative.");
  return sumKobo(amounts);
}
