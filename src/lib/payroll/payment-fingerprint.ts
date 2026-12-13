/**
 * Pure rules for payment integrity (payroll controls P5). No database here.
 *
 * A payroll's FINGERPRINT is what was approved to be paid: how many people, the total net pay in kobo, and a digest of every payable line (record, employee, net pay,
 * and a KEYED hash of the bank and account, never the account number itself). It is taken at approval and compared again at lock, when payment batches are made and
 * when they are released, so money can only go out for the payroll that was approved.
 */
import { createHash } from "node:crypto";
import { sumKobo, type Kobo } from "../money-exact";

/** One payable line (net pay above zero). `accountKey` is the company's keyed hash of the account number ("" when there is none). */
export type PayableLine = { recordId: string; employeeId: string; netKobo: Kobo; bankName: string | null; accountKey: string };

export type Fingerprint = { fingerprint: string; count: number; netKobo: Kobo };

const bankKey = (b: string | null) => (b ?? "").replace(/\s+/g, " ").trim().toUpperCase();

/** The fingerprint of a set of payable lines. The order the lines arrive in does not matter. */
export function fingerprintOf(lines: readonly PayableLine[]): Fingerprint {
  const sorted = [...lines].sort((a, b) => (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0));
  const h = createHash("sha256");
  h.update("wfp-payment-fingerprint-v1\n");
  for (const l of sorted) h.update(`${l.recordId}|${l.employeeId}|${l.netKobo}|${bankKey(l.bankName)}|${l.accountKey}\n`);
  const netKobo = sumKobo(sorted.map((l) => l.netKobo));
  h.update(`count=${sorted.length}|net=${netKobo}`);
  return { fingerprint: h.digest("hex"), count: sorted.length, netKobo };
}

export type Approved = { fingerprint: string; count: number; netKobo: Kobo };

const naira = (k: number) => (k / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What differs between the approved payroll and what is about to be paid, in words. Nothing when they agree. The count and the total are named; when both agree but the
 * fingerprint does not, the lines themselves changed (a different person, amount or account).
 */
export function fingerprintProblem(approved: Approved, current: Fingerprint): string | null {
  if (approved.fingerprint === current.fingerprint && approved.count === current.count && approved.netKobo === current.netKobo) return null;
  const diffs: string[] = [];
  if (approved.count !== current.count) diffs.push(`${approved.count} people were approved but ${current.count} would be paid`);
  if (approved.netKobo !== current.netKobo) diffs.push(`the approved net pay was ₦${naira(approved.netKobo)} but ₦${naira(current.netKobo)} would be paid`);
  if (!diffs.length) diffs.push("the lines changed after approval (a person, an amount or an account is not what was approved)");
  return `This payroll is not what was approved: ${diffs.join("; ")}. Send it back, recalculate and approve it again before paying.`;
}

/** The count and total of the payments that stand for a payroll (every payment that has not been replaced by a retry), against what was approved. */
export function releaseProblem(approved: Approved, standing: { count: number; netKobo: Kobo }): string | null {
  if (approved.count === standing.count && approved.netKobo === standing.netKobo) return null;
  const diffs: string[] = [];
  if (approved.count !== standing.count) diffs.push(`${approved.count} people were approved but the payment batches hold ${standing.count}`);
  if (approved.netKobo !== standing.netKobo) diffs.push(`the approved net pay was ₦${naira(approved.netKobo)} but the batches total ₦${naira(standing.netKobo)}`);
  return `The payment batches do not match the approved payroll: ${diffs.join("; ")}. Nothing can be released until they agree.`;
}
