/**
 * Pure rules for archiving payrolls when an accounting period is closed (payroll governance step 4b, docs/plans/payroll-governance-plan.md). No database here.
 *
 * Archiving never happens by itself and never by a button: it follows the AUTHORISED close of the accounting period (the person with the approve permission, never the one who soft
 * closed it). At that moment every payroll of the period that qualifies is archived; one that does not qualify is left exactly as it was and the reason is reported.
 *
 * A payroll qualifies when ALL of these hold:
 *   - it is posted (approved and locked, or later) and not archived or superseded;
 *   - no critical finding is open against it;
 *   - it is Reconciled (payslips, ledger and bank agree to the kobo), OR a waiver for it has been approved by a second person (a waiver is an exception: it never makes it Reconciled);
 *   - its payment has been processed: every payment that has not been replaced by a retry is paid (a payroll with no batch is not). The database asks the same (20270302090000).
 *
 * The same rules decide the period-close check. For a company that has the payroll controls switched on, a posted payroll that is neither Reconciled nor waived stops the period
 * closing, and nothing can close over it (it is a HARD check: the one-person waiver of a pending item must not become a way round the independent waiver). For other companies the
 * check is shown for information. An open critical finding stops the close for every company.
 */
import type { CloseCheck } from "@/lib/period-close";
import { PAYMENT_STATE_LABEL, type PaymentState } from "@/lib/payroll/payment-state";
import { isRunFrom, runStatusRank } from "@/lib/run-status";

export type ArchiveFacts = {
  status: string;
  paymentState: PaymentState;
  /** A waiver for this payroll has been approved by a person other than whoever asked. */
  waiverApproved: boolean;
  openCriticalFindings: number;
};

export type ArchiveVerdict = { eligible: true } | { eligible: false; reason: string };

export function archiveVerdict(f: ArchiveFacts): ArchiveVerdict {
  if (f.status === "ARCHIVED") return { eligible: false, reason: "It is already archived." };
  if (!isRunFrom(f.status, "LOCKED")) return { eligible: false, reason: "It is not posted (approved and locked), or it was replaced by another payroll." };
  if (f.openCriticalFindings > 0) return { eligible: false, reason: `${f.openCriticalFindings} critical finding${f.openCriticalFindings === 1 ? " is" : "s are"} still open against it.` };
  if (runStatusRank(f.status) < runStatusRank("RECONCILED") && !f.waiverApproved) return { eligible: false, reason: "It is neither reconciled nor covered by an approved waiver." };
  if (f.paymentState !== "PAID") return { eligible: false, reason: `Its payment is not complete (${PAYMENT_STATE_LABEL[f.paymentState].toLowerCase()}).` };
  return { eligible: true };
}

/** Whether a posted payroll is settled for the purpose of closing the period: Reconciled (or archived), or waived. */
export function isReconciledOrWaived(status: string, waiverApproved: boolean): boolean {
  return runStatusRank(status) >= runStatusRank("RECONCILED") || waiverApproved;
}

export type CloseRunFacts = { label: string; status: string; waiverApproved: boolean; openCriticalFindings: number };

const listed = (labels: string[]) => `${labels.slice(0, 3).join(", ")}${labels.length > 3 ? ` and ${labels.length - 3} more` : ""}`;

/**
 * The two payroll checks of a period close, over the posted payrolls whose pay period ends inside it.
 * `controlsOn` is the company's "payroll review required" switch (the payroll controls): on, an unsettled payroll stops the close; off, it is shown for information.
 */
export function payrollCloseChecks(runs: CloseRunFacts[], controlsOn: boolean): CloseCheck[] {
  const posted = runs.filter((r) => isRunFrom(r.status, "LOCKED"));
  const unsettled = posted.filter((r) => !isReconciledOrWaived(r.status, r.waiverApproved)).map((r) => r.label);
  const flagged = posted.filter((r) => r.openCriticalFindings > 0).map((r) => r.label);
  const checks: CloseCheck[] = [
    {
      code: "PAYROLL_RECONCILED",
      label: "Payroll runs reconciled or waived",
      kind: controlsOn ? "HARD" : "ADVISORY",
      status: unsettled.length ? (controlsOn ? "FAIL" : "WARN") : "PASS",
      detail: unsettled.length
        ? `${unsettled.length} posted payroll run(s) ending in this period are neither reconciled nor covered by an approved waiver: ${listed(unsettled)}.${controlsOn ? " Tie each out, or have a waiver approved by a second person." : ""}`
        : posted.length
          ? "Every posted payroll run ending in this period is reconciled or waived."
          : "No posted payroll run ends in this period.",
      count: unsettled.length,
    },
  ];
  // shown only when there is something to resolve: a clean company sees no extra line
  if (flagged.length)
    checks.push({
      code: "PAYROLL_CRITICAL_FINDINGS",
      label: "Critical payroll findings resolved",
      kind: "HARD",
      status: "FAIL",
      detail: `A critical finding is still open against ${flagged.length} payroll run(s) ending in this period: ${listed(flagged)}. It has to be resolved first.`,
      count: flagged.length,
    });
  return checks;
}
