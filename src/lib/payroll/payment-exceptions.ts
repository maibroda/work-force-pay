/**
 * Pure rules for payment exceptions (payroll controls P5). No database here.
 *
 * A CRITICAL exception puts a hold on the payroll's payments until someone who did not prepare or release it writes why it is fine. Each exception has a stable KEY,
 * so the same problem is never raised twice and a resolved one stays resolved. Details are ids only: never a name, an amount or an account number.
 */
import type { PayableLine } from "./payment-fingerprint";

export const PAYMENT_EXCEPTION_CATEGORIES = ["DUPLICATE_EMPLOYEE", "SHARED_ACCOUNT", "NO_BANK_DETAILS", "REPLACED_PAYMENT_PAID"] as const;
export type PaymentExceptionCategory = (typeof PAYMENT_EXCEPTION_CATEGORIES)[number];

export const PAYMENT_EXCEPTION_LABEL: Record<PaymentExceptionCategory, string> = {
  DUPLICATE_EMPLOYEE: "The same employee would be paid twice",
  SHARED_ACCOUNT: "One account number is used by different employees",
  NO_BANK_DETAILS: "A person has no usable bank details",
  REPLACED_PAYMENT_PAID: "A payment that was tried again was reported paid after all, so the person may be paid twice",
};

export const MIN_HOLD_REASON = 10;
export const MAX_HOLD_REASON = 1000;

export type DetectedException = { key: string; category: PaymentExceptionCategory; severity: "CRITICAL"; employeeIds: string[]; recordIds: string[] };

/** A line with its bank details as they stand on the payroll record (the account number itself is only used here to check its shape, never kept). */
export type CheckedLine = PayableLine & { accountNumber: string | null };

const bankKey = (b: string | null) => (b ?? "").replace(/\s+/g, " ").trim().toUpperCase();

/** Why a line's bank details cannot be paid to, or null. The same shape rule the bank file uses: an account number of 10 digits, and a bank name. */
export function bankDetailProblem(bankName: string | null, accountNumber: string | null): string | null {
  const account = (accountNumber ?? "").replace(/\s/g, "");
  if (!account) return "No account number.";
  if (!/^\d{10}$/.test(account)) return "The account number is not 10 digits.";
  if (!bankName?.trim()) return "No bank name.";
  return null;
}

export function paymentExceptions(lines: readonly CheckedLine[]): DetectedException[] {
  const out: DetectedException[] = [];
  const byEmployee = new Map<string, CheckedLine[]>();
  for (const l of lines) byEmployee.set(l.employeeId, [...(byEmployee.get(l.employeeId) ?? []), l]);
  for (const [employeeId, list] of byEmployee)
    if (list.length > 1) out.push({ key: `DUPLICATE_EMPLOYEE:${employeeId}`, category: "DUPLICATE_EMPLOYEE", severity: "CRITICAL", employeeIds: [employeeId], recordIds: list.map((l) => l.recordId).sort() });

  // one account number (same keyed hash, same bank) under two or more DIFFERENT employees
  const byAccount = new Map<string, CheckedLine[]>();
  for (const l of lines) if (l.accountKey) byAccount.set(`${l.accountKey}|${bankKey(l.bankName)}`, [...(byAccount.get(`${l.accountKey}|${bankKey(l.bankName)}`) ?? []), l]);
  for (const [k, list] of byAccount) {
    const people = [...new Set(list.map((l) => l.employeeId))].sort();
    if (people.length > 1) out.push({ key: `SHARED_ACCOUNT:${k.split("|")[0].slice(0, 16)}:${people.join(",")}`, category: "SHARED_ACCOUNT", severity: "CRITICAL", employeeIds: people, recordIds: list.map((l) => l.recordId).sort() });
  }

  for (const l of lines)
    if (bankDetailProblem(l.bankName, l.accountNumber))
      out.push({ key: `NO_BANK_DETAILS:${l.employeeId}`, category: "NO_BANK_DETAILS", severity: "CRITICAL", employeeIds: [l.employeeId], recordIds: [l.recordId] });
  return out.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** The reason for resolving an exception, or the problem with it. */
export function holdReasonProblem(reason: string | null | undefined): string | null {
  const r = (reason ?? "").trim();
  if (r.length < MIN_HOLD_REASON) return `Write why this is fine (at least ${MIN_HOLD_REASON} characters).`;
  if (r.length > MAX_HOLD_REASON) return `The reason is too long (at most ${MAX_HOLD_REASON} characters).`;
  return null;
}
