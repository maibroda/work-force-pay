/**
 * The one rule for "this new guard has no contract rate to be paid from", shared by the checker at upload (a WARNING, validate.ts) and by the pre-flight before the guards are posted (a REFUSAL,
 * staff-preflight.ts). A guard with no personal gross is paid from the contract rate for their client and grade (`resolve` in src/server/services/rates.ts). The rate is judged on the later of the
 * deployment date and today, so a guard deployed in the past is judged on the rate in force now, which is the day the minimum wage warning judges too. A guard who has left is not asked for a rate.
 * Pure: no database, no framework, and no money amount (only whether a rate exists).
 */
export interface ContractRateLine {
  clientCode: string;
  gradeName: string;
  /** YYYY-MM-DD. */
  effectiveFrom: string;
  /** YYYY-MM-DD, or null while it has no end. */
  effectiveTo: string | null;
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface ContractRateQuestion {
  client: string;
  grade: string;
  /** The deployment date, YYYY-MM-DD. */
  deployed: string;
  /** The exit date, YYYY-MM-DD, or null / empty when the guard has not left. */
  exited: string | null;
  status: string;
  /** Today, YYYY-MM-DD (West Africa Time). */
  today: string;
  rates: readonly ContractRateLine[];
}

/** The day judged when the guard has no contract rate in force on it and has not left; null when a rate exists or the guard has left. */
export function judgedDayWithNoContractRate(q: ContractRateQuestion): string | null {
  const judged = q.deployed > q.today ? q.deployed : q.today;
  const left = sameText(q.status, "Exited") || (q.exited !== null && q.exited !== "" && q.exited < judged);
  if (left) return null;
  const c = q.client.toUpperCase();
  const hasRate = q.rates.some((x) => x.clientCode.toUpperCase() === c && sameText(x.gradeName, q.grade) && x.effectiveFrom <= judged && (x.effectiveTo === null || x.effectiveTo >= judged));
  return hasRate ? null : judged;
}
