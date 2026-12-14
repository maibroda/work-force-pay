/**
 * Pure rules for the two stages of reconciliation (payroll controls P6). No database here.
 *
 *   Stage 1, before payment: the payslips, the ledger and the payments about to be released agree to the kobo, in total and line by line, and the bank payment file (if one is
 *   made) agrees with them. Certified by someone who did not prepare, submit or approve the payroll.
 *   Stage 2, after payment: the same payslips and ledger agree with the payments that are PROVED paid. Only that makes the payroll Reconciled.
 */
import { sumKobo, type Kobo } from "../money-exact";

export type SlipLine = { recordId: string; netKobo: Kobo };
export type PayLine = { recordId: string; amountKobo: Kobo };

/** Payslip lines against the payments, one by one (by payslip, so two people paid the same amount cannot hide a swap). Plain words; none when every line agrees. */
export function lineProblems(slips: readonly SlipLine[], pays: readonly PayLine[]): string[] {
  const out: string[] = [];
  const payBy = new Map<string, Kobo[]>();
  for (const p of pays) payBy.set(p.recordId, [...(payBy.get(p.recordId) ?? []), p.amountKobo]);
  const slipIds = new Set(slips.map((s) => s.recordId));
  let missing = 0;
  let differ = 0;
  for (const s of slips) {
    const list = payBy.get(s.recordId);
    if (!list) {
      if (s.netKobo > 0) missing++;
    } else if (list.length > 1 || list[0] !== s.netKobo) differ++;
  }
  const stray = [...payBy.keys()].filter((id) => !slipIds.has(id)).length;
  if (missing) out.push(`${missing} payslip${missing === 1 ? " has" : "s have"} no payment.`);
  if (stray) out.push(`${stray} payment${stray === 1 ? " has" : "s have"} no payslip.`);
  if (differ) out.push(`${differ} line${differ === 1 ? " differs" : "s differ"} between the payslip and the payment (an amount, or a person paid twice).`);
  return out;
}

/** What the bank payment files of a payroll add up to, and the people deliberately left out of them. */
export type FileSummary = { rows: number; totalKobo: Kobo; leftOutCount: number; leftOutKobo: Kobo };

/**
 * The bank payment file against the payments. Every payment must be either a row in the file or a person named as left out. Nothing when there is no file and none is required;
 * a plain refusal when one is required and missing.
 */
export function fileProblem(file: FileSummary | null, standing: { count: number; totalKobo: Kobo }, required: boolean): string | null {
  if (!file) return required ? "No bank payment file has been made for this payroll, and this company pays by file. Make it first so it can be checked." : null;
  const people = file.rows + file.leftOutCount;
  const total = sumKobo([file.totalKobo, file.leftOutKobo]);
  const out: string[] = [];
  if (people !== standing.count) out.push(`the file holds ${file.rows} people plus ${file.leftOutCount} left out, but ${standing.count} are to be paid`);
  if (total !== standing.totalKobo) out.push(`the file and the people left out add up to ${total / 100} but the payments total ${standing.totalKobo / 100}`);
  return out.length ? `The bank payment file does not match the payments: ${out.join("; ")}.` : null;
}

export type OutcomeLike = { outcome: string; source: string; evidence: string };

/**
 * Whether a payment is PROVED paid: it stands PAID (its latest outcome is PAID), and a bank statement line, or a person who gave the bank's own reference, says so. A payment that was
 * only "marked paid with its batch", or marked by hand with no reference, is not proof. `events` are in the order they happened.
 */
export function evidencedPaid(events: readonly OutcomeLike[]): boolean {
  const last = events[events.length - 1];
  if (!last || last.outcome !== "PAID") return false;
  return events.some((e) => e.outcome === "PAID" && (e.source === "BANK_STATEMENT" || (e.source === "MANUAL" && e.evidence.trim().length > 0)));
}

/** Who may certify the stage before payment: not whoever prepared, submitted or approved the payroll. */
export function prePaymentCertifierProblem(userId: string, run: { preparedByUserIds: readonly string[]; submittedByUserId: string | null; approvedByUserId: string | null }): string | null {
  if (run.preparedByUserIds.includes(userId)) return "You prepared this payroll, so someone else has to certify it before payment.";
  if (run.submittedByUserId === userId) return "You submitted this payroll, so someone else has to certify it before payment.";
  if (run.approvedByUserId === userId) return "You approved this payroll, so someone else has to certify it before payment.";
  return null;
}
