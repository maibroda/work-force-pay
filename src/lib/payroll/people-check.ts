/**
 * The checks on a person's record that need no pay figures (docs/plans/payroll-precheck.md).
 *
 * Pure. Two callers use these same functions so the wording and severity can never drift apart:
 * the payroll run's validation (src/server/services/payroll.ts, validate()) and the read-only People check
 * a payroll officer sees before calculating (src/server/services/payroll-precheck.ts).
 */

export interface PersonIssue {
  category: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  code: string;
  message: string;
}

/** Who a person-record check is about, as the payroll run already knows them. */
export interface PersonForCheck {
  tag: string; // "EMP-00123 Ada Obi"
  status: string;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
}

/** A payment account that is missing a part, or whose number is not a 10-digit NUBAN. */
export function bankIssue(p: Pick<PersonForCheck, "tag" | "bankName" | "accountNumber" | "accountName">): PersonIssue | null {
  const missing = [!p.bankName && "bank", !p.accountNumber && "account number", !p.accountName && "account name"].filter(Boolean);
  if (missing.length) return { category: "BANK", severity: "CRITICAL", code: "BANK_MISSING", message: `${p.tag}: missing ${missing.join(", ")} — no payment account.` };
  if (!/^\d{10}$/.test(p.accountNumber ?? ""))
    return { category: "BANK", severity: "CRITICAL", code: "BANK_INVALID", message: `${p.tag}: account number ${p.accountNumber} is not a valid 10-digit NUBAN.` };
  return null;
}

/** An active person with no current deployment and no personal pay rate has nothing to be paid from. */
export function noDeploymentIssue(p: Pick<PersonForCheck, "tag" | "status">, hasActiveDeployment: boolean, hasPersonalPayRate: boolean): PersonIssue | null {
  if (p.status === "ACTIVE" && !hasActiveDeployment && !hasPersonalPayRate)
    return { category: "POPULATION", severity: "WARNING", code: "NO_DEPLOYMENT", message: `${p.tag} has no current deployment.` };
  return null;
}

/** Work recorded after the person's exit date. `exitDate` is only passed for a person who has exited. */
export function workAfterExitIssue(p: Pick<PersonForCheck, "tag">, exitDate: string | null, recordsAfterExit: number): PersonIssue | null {
  if (!exitDate || recordsAfterExit <= 0) return null;
  return { category: "ATTENDANCE", severity: "CRITICAL", code: "WORK_AFTER_EXIT", message: `${p.tag} has ${recordsAfterExit} work record(s) after exit date ${exitDate}.` };
}

/**
 * A personal pay rate with an end date that is close (docs/plans/csv-import-pay-rate-expiry.md, section 4.4). A warning only: it changes no figure and blocks nothing.
 * After the last day the rate no longer applies, so the person is paid from their site's contract rate if they have one, and otherwise has no pay rate until a new one is approved.
 */
export function payRateEndingIssue(p: Pick<PersonForCheck, "tag">, endsOn: string): PersonIssue {
  return {
    category: "SALARY",
    severity: "WARNING",
    code: "PAY_RATE_ENDING",
    message: `${p.tag}: the personal pay rate ends on ${endsOn}. After that day it no longer applies: without a new one the person is paid from the contract rate of their site, or has no pay rate.`,
  };
}

/** The wording of the queue notices (shared by the run and the People check). */
export function pendingOvertimeIssue(n: number): PersonIssue | null {
  return n > 0 ? { category: "OVERTIME", severity: "WARNING", code: "OVERTIME_PENDING", message: `${n} overtime line(s) awaiting approval are not included.` } : null;
}
export function pendingArrearsIssue(n: number): PersonIssue | null {
  return n > 0 ? { category: "ARREARS", severity: "INFO", code: "ARREARS_PENDING", message: `${n} arrears request(s) awaiting approval are not included.` } : null;
}
export function pendingDeductionsIssue(n: number): PersonIssue | null {
  return n > 0 ? { category: "DEDUCTIONS", severity: "INFO", code: "DEDUCTION_PENDING", message: `${n} deduction(s) awaiting approval are not included.` } : null;
}

/** "Bank details changed on …": the recent-change watch. `appliedAt` is a date, `requestedBy` and `decidedBy` are names. */
export function bankRecentlyChangedIssue(appliedAt: Date, requestedBy: string, decidedBy: string | null): PersonIssue {
  return {
    category: "BANK",
    severity: "WARNING",
    code: "BANK_RECENTLY_CHANGED",
    message: `Bank details changed on ${appliedAt.toISOString().slice(0, 10)} (requested by ${requestedBy}, approved by ${decidedBy}) — confirm with the employee before paying.`,
  };
}

/**
 * The ONE rule for which of two people comes first when they share a detail: the lower staff number, compared by its number (EMP-9 before EMP-10), not letter by letter.
 * findDuplicates sorts with it, so the People check and the pay run name the same person and write the same sentence (docs/plans/payroll-precheck-duplicate-order.md).
 */
export function compareStaffNumbers(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** A suspected duplicate. A shared bank account is the dangerous one. */
export function duplicateIssue(type: string, value: string, employeeNumbers: string[]): PersonIssue {
  return {
    category: "DUPLICATES",
    severity: type === "BANK_ACCOUNT" ? "CRITICAL" : "WARNING",
    code: `DUPLICATE_${type}`,
    message: `Suspected duplicate (${type.replace("_", " ").toLowerCase()} ${value}): ${employeeNumbers.join(", ")}.`,
  };
}

/** Which people belong in a pay month: the same rule the payroll run uses to pick them. */
export function periodPeopleWhere(orgId: string, period: { startDate: Date; endDate: Date }) {
  return {
    organizationId: orgId,
    employmentDate: { lte: period.endDate },
    // a person brought in by the onboarding workbook is not paid until a named person has activated them: this is an AND, so attendance in the month cannot bring them back in through the OR below
    status: { not: "ONBOARDING" as const },
    OR: [
      { status: { notIn: ["TERMINATED", "RESIGNED", "EXITED"] as ("TERMINATED" | "RESIGNED" | "EXITED")[] } },
      { exitDate: { gte: period.startDate } },
      { workRegister: { some: { date: { gte: period.startDate, lte: period.endDate } } } },
    ],
  };
}
