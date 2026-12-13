/**
 * Pure rules for the owner's payroll controls report. No database here.
 *
 * The report is read-only. It gathers what the earlier governance steps already record (who can run payroll, the Tenant Owner, the sole-operator exceptions and their independent
 * reviews, reconciliation waivers and their follow-ups, critical findings, and posted payrolls that are neither reconciled nor waived) and says in plain words which of it needs the
 * owner's attention. This file decides that; the service gathers the facts.
 */

export const REPORT_DAYS = [30, 90, 365] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];
export const DEFAULT_REPORT_DAYS: ReportDays = 90;

/** How far back the report looks at changes: 30, 90 or 365 days. Anything else (a typed-in address, a stray value) gives the default. */
export function reportDays(value: string | undefined): ReportDays {
  const n = value && /^\d+$/.test(value) ? Number(value) : NaN;
  return (REPORT_DAYS as readonly number[]).includes(n) ? (n as ReportDays) : DEFAULT_REPORT_DAYS;
}

export function windowStart(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/** What each of the five payroll-control permissions lets a person do, in plain words (the people table and the exports use these). */
export const RESPONSIBILITY_LABELS: Record<string, string> = {
  "payroll.run": "Run payroll",
  "payroll.review": "Review payroll",
  "payroll.approve": "Approve payroll",
  "payroll.lock": "Lock payroll",
  "payment.manage": "Pay out",
};

export type AttentionLevel = "RED" | "AMBER" | "INFO";
export type Attention = { level: AttentionLevel; text: string };

export type AttentionFacts = {
  owner: "NONE" | "OK" | "NEEDS_REASSIGNING";
  /** The company's "payroll review required" switch. */
  reviewRequired: boolean;
  /** Active people who can run, review, approve, lock or pay a payroll. */
  payrollUsers: number;
  /** Sole-operator approvals whose independent review is not done (overdue ones included). */
  exceptionsOutstanding: number;
  exceptionsOverdue: number;
  /** Independent reviews that were completed and recorded concerns. */
  exceptionReviewsWithConcerns: number;
  waiverFollowUpsOpen: number;
  waiverFollowUpsOverdue: number;
  openCriticalFindings: number;
  /** Posted payrolls that are neither reconciled nor covered by an approved waiver. */
  unsettledPosted: number;
  /** Payrolls approved in the period on the two-person route: the preparer reviewed their own payroll and the approver examined the evidence (founder decision D3). */
  twoPersonApprovals: number;
};

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const ORDER: Record<AttentionLevel, number> = { RED: 0, AMBER: 1, INFO: 2 };

/** The things the owner should look at, most serious first. Empty when all is in order. */
export function attentionItems(f: AttentionFacts): Attention[] {
  const out: Attention[] = [];
  if (f.owner === "NONE") out.push({ level: "AMBER", text: "No Tenant Owner has been designated. Governance exceptions need one: designate one under Settings, Users." });
  if (f.owner === "NEEDS_REASSIGNING") out.push({ level: "RED", text: "The Tenant Owner has lost Company Administrator access or been switched off. Designate an owner again: governance exceptions are blocked until then." });

  if (f.payrollUsers === 0) out.push({ level: "AMBER", text: "Nobody active can run payroll for this company." });
  else if (f.payrollUsers === 1) out.push({ level: "INFO", text: "Only one person can run payroll, so the sole-operator exception is available (one payroll at a time, with an independent review afterwards)." });
  else if (f.payrollUsers === 2) out.push({ level: "INFO", text: "Two people can run payroll, so this counts as a small company: they may review their own payroll, and approval stays with someone else." });
  if (!f.reviewRequired && f.payrollUsers >= 3) out.push({ level: "AMBER", text: `Payroll review is not required for this company, although ${f.payrollUsers} people can run payroll.` });

  if (f.twoPersonApprovals > 0)
    out.push({
      level: "INFO",
      text: `${n(f.twoPersonApprovals, "payroll was", "payrolls were")} approved on the two-person route: the preparer reviewed their own payroll and someone else approved it after examining the evidence. That is a compensating control, not independent review.`,
    });

  if (f.exceptionsOverdue > 0) out.push({ level: "RED", text: `${n(f.exceptionsOverdue, "independent review of a sole-operator approval is", "independent reviews of sole-operator approvals are")} overdue.` });
  const notDue = f.exceptionsOutstanding - f.exceptionsOverdue;
  if (notDue > 0) out.push({ level: "AMBER", text: `${n(notDue, "independent review of a sole-operator approval is", "independent reviews of sole-operator approvals are")} waiting, not yet due.` });
  if (f.exceptionReviewsWithConcerns > 0) out.push({ level: "RED", text: `${n(f.exceptionReviewsWithConcerns, "independent review", "independent reviews")} of a sole-operator approval recorded concerns.` });

  if (f.waiverFollowUpsOverdue > 0) out.push({ level: "RED", text: `${n(f.waiverFollowUpsOverdue, "waiver follow-up is", "waiver follow-ups are")} overdue: the payroll still has to be tied out for real.` });
  const openNotDue = f.waiverFollowUpsOpen - f.waiverFollowUpsOverdue;
  if (openNotDue > 0) out.push({ level: "AMBER", text: `${n(openNotDue, "waiver follow-up is", "waiver follow-ups are")} still open, not yet due.` });
  if (f.openCriticalFindings > 0) out.push({ level: "RED", text: `${n(f.openCriticalFindings, "critical finding is", "critical findings are")} open: it blocks the payroll's waiver, its tie-out and the close of its period.` });
  if (f.unsettledPosted > 0) out.push({ level: "AMBER", text: `${n(f.unsettledPosted, "posted payroll is", "posted payrolls are")} neither reconciled nor waived.` });

  return out.map((a, i) => ({ a, i })).sort((x, y) => ORDER[x.a.level] - ORDER[y.a.level] || x.i - y.i).map((x) => x.a);
}
