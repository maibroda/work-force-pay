import type { Permission } from "./auth/permissions";

/**
 * "What needs you" (docs/plans/navigation-and-home.md, docs/plans/approval-inbox.md): the queues that are waiting on the signed-in person. It feeds the card on the dashboard and the bell at the
 * top of every page. Pure: which queues apply to a person and how each is worded. The counts and the items come from src/server/services/waiting-on-me.ts, which applies the same separation rule
 * each queue applies when an item is decided, so a person is never shown (or counted for) something they are barred from deciding. Nothing here grants access: every link goes to a page that
 * checks permission and module itself.
 */
export type QueueArea = "Payroll" | "Finance" | "HR" | "Operations" | "Bureau" | "Settings";

export interface QueueDef {
  key: QueueKey;
  area: QueueArea;
  /** The heading of one item in the bell's list. */
  title: string;
  /** The page the link opens. */
  href: string;
  /** What it takes to OPEN that page (the same permission its page asks for). */
  pagePerm: Permission;
  /** What it takes to DECIDE an item in it. Null when the right is not a role permission (a named approver, a grant, a supervisor's own site): the service checks it. */
  decidePerm: Permission | null;
  /** The thing counted, singular and plural. */
  noun: [string, string];
  /** How the count is worded after the number. */
  waiting: string;
}

const YOURS = "waiting for your decision";
const APPROVAL = "waiting for your approval";

type Row = [area: QueueArea, title: string, href: string, pagePerm: Permission, decidePerm: Permission | null, one: string, many: string, waiting?: string];

/** One line per queue. Adding a queue means adding a line here and its source in waiting-on-me.ts (the type check fails until both exist). */
const DEFS = {
  ATTENDANCE: ["Operations", "Attendance approval required", "/operations/attendance-approval", "attendance.approve", "attendance.approve", "attendance day", "attendance days", APPROVAL],
  PAY_RATES: ["Payroll", "Pay rate approval required", "/employees/pay-rates", "override.manage", "payrate.approve", "pay rate proposal", "pay rate proposals"],
  DETAIL_CHANGES: ["HR", "Bank, tax or pension change", "/employees/change-requests", "employee.sensitive", "employee.approve", "bank, tax or pension change request", "bank, tax or pension change requests"],
  TRAINING: ["HR", "Training request", "/hr/training-requests", "hr.view", "hr.manage", "training request", "training requests", "waiting for HR to decide"],
  DATA_REQUESTS: ["HR", "Data access request", "/hr/data-requests", "hr.view", "hr.manage", "data access request", "data access requests", "open"],

  PAYROLL_RUNS: ["Payroll", "Payroll approval required", "/payroll/runs", "payroll.view", "payroll.approve", "payroll", "payrolls", APPROVAL],
  RECON_WAIVERS: ["Payroll", "Reconciliation waiver approval required", "/payroll/runs", "payroll.view", "reconciliation.waiver", "reconciliation waiver", "reconciliation waivers"],
  PAID_OUTSIDE_BANK: ["Payroll", "Payment made outside the bank to approve", "/payments/transactions", "payroll.view", "payroll.approve", "payment made outside the bank", "payments made outside the bank", APPROVAL],
  OVERTIME: ["Payroll", "Overtime approval required", "/payroll/overtime", "payroll.view", "payroll.inputs.approve", "overtime entry", "overtime entries", APPROVAL],
  DEDUCTIONS: ["Payroll", "Deduction approval required", "/payroll/deductions", "payroll.view", "payroll.inputs.approve", "deduction", "deductions", APPROVAL],
  OTHER_EARNINGS: ["Payroll", "Earning approval required", "/payroll/earnings", "payroll.view", "payroll.inputs.approve", "other earning", "other earnings", APPROVAL],
  ARREARS: ["Payroll", "Arrears approval required", "/payroll/arrears", "payroll.view", "payroll.inputs.approve", "arrears item", "arrears items", APPROVAL],
  HOLIDAY_ADJUSTMENTS: ["Payroll", "Holiday adjustment to review", "/payroll/holidays", "payroll.view", "payroll.inputs.approve", "holiday adjustment", "holiday adjustments", "waiting for your review"],
  CLIENT_INPUTS: ["Payroll", "Client input file to accept", "/payroll/client-inputs", "payroll.view", "payroll.inputs.approve", "client input file", "client input files", YOURS],
  SETTLEMENTS: ["Payroll", "Final settlement approval required", "/payroll/settlements", "payroll.view", "settlement.approve", "final settlement", "final settlements", APPROVAL],
  LOANS: ["Payroll", "Loan approval required", "/payroll/loans", "payroll.view", "loan.approve", "loan or salary advance", "loans or salary advances", APPROVAL],
  HOURLY_RATES: ["Payroll", "Hourly rate approval required", "/payroll/hourly-pay", "payroll.view", "payrate.approve", "hourly rate", "hourly rates", APPROVAL],
  PAY_BASIS: ["Payroll", "Paid-days basis approval required", "/payroll/hourly-pay", "payroll.view", "payrate.approve", "paid-days basis change", "paid-days basis changes", APPROVAL],
  PAY_METHODS: ["Payroll", "Change of pay method to approve", "/payroll/hourly-pay", "payroll.view", "payrate.approve", "change of pay method", "changes of pay method", YOURS],

  INVOICES: ["Finance", "Invoice approval required", "/finance/invoices", "client.view", "invoice.approve", "client invoice", "client invoices", APPROVAL],
  PURCHASE_ORDERS: ["Finance", "Purchase order approval required", "/finance/purchase-orders", "gl.view", "purchase.approve", "purchase order", "purchase orders", APPROVAL],
  BILL_EXCEPTIONS: ["Finance", "Supplier bill exception to approve", "/finance/payables", "gl.view", "purchase.approve", "supplier bill with exceptions", "supplier bills with exceptions", YOURS],
  REFUNDS: ["Finance", "Refund approval required", "/finance/receipts", "gl.view", "receipt.approve", "client refund", "client refunds", APPROVAL],
  CLIENT_NOTES: ["Finance", "Credit or debit note approval required", "/finance/notes", "gl.view", "note.approve", "credit or debit note", "credit or debit notes", APPROVAL],
  JOURNALS: ["Finance", "Journal approval required", "/accounting/manual-journals", "gl.view", "journal.approve", "journal", "journals", APPROVAL],
  REVERSALS: ["Finance", "Journal reversal approval required", "/accounting/reversals", "gl.view", "journal.approve", "journal reversal", "journal reversals", APPROVAL],
  TAX_RATES: ["Finance", "Tax rate approval required", "/accounting/tax-codes", "gl.view", "tax.approve", "tax rate", "tax rates", APPROVAL],
  BILLING_RULES: ["Finance", "Billing rule approval required", "/finance/billing-rules", "gl.view", "billing.rule.approve", "billing rule", "billing rules", APPROVAL],

  LEAVE: ["HR", "Leave approval required", "/leave", "leave.view", "leave.approve", "leave request", "leave requests", APPROVAL],
  SICK_SPELLS: ["HR", "Sickness absence to decide", "/leave", "leave.view", "leave.manage", "sickness spell", "sickness spells", YOURS],
  EXITS: ["HR", "Exit approval required", "/hr/exits", "hr.view", "hr.approve", "staff exit", "staff exits", APPROVAL],
  DISCIPLINE: ["HR", "Disciplinary record to approve", "/hr/discipline", "discipline.view", "hr.approve", "disciplinary or commendation record", "disciplinary or commendation records", APPROVAL],
  DOCUMENTS: ["HR", "Document to review", "/hr/documents", "document.view", "document.approve", "employee document", "employee documents", "waiting for your review"],
  REQUISITIONS: ["HR", "Job requisition approval required", "/hr/requisitions", "hr.view", "hr.approve", "job requisition", "job requisitions", APPROVAL],
  OFFERS: ["HR", "Job offer approval required", "/hr/candidates", "hr.view", "hr.approve", "job offer", "job offers", APPROVAL],
  SELECTIONS: ["HR", "Candidate selection to decide", "/hr/candidates", "hr.view", "hr.approve", "candidate selection", "candidate selections", YOURS],
  TRAINING_COSTS: ["HR", "Training cost approval required", "/hr/training-spend", "hr.view", "hr.approve", "training cost line", "training cost lines", APPROVAL],
  PROMOTIONS: ["HR", "Promotion approval required", "/hr/promotions", "hr.view", "hr.approve", "promotion proposal", "promotion proposals", APPROVAL],
  AWARDS: ["HR", "Award nomination to decide", "/hr/recognition", "hr.view", "hr.approve", "award nomination", "award nominations", YOURS],
  APPRAISALS: ["HR", "Appraisal to sign off", "/hr/appraisals", "appraisal.view", "appraisal.approve", "appraisal", "appraisals", "waiting for your sign-off"],
  ERASURES: ["HR", "Data erasure approval required", "/employees", "employee.view", "hr.approve", "data erasure request", "data erasure requests", APPROVAL],
  GUARANTORS: ["HR", "Guarantor to verify", "/employees/guarantors", "employee.sensitive", "hr.manage", "guarantor", "guarantors", "waiting to be verified"],
  IMPROVEMENT_PLANS: ["HR", "Improvement plan approval required", "/hr/improvement-plans", "pip.view", "pip.approve", "improvement plan step", "improvement plan steps", APPROVAL],
  PROBATION_REVIEWS: ["HR", "Probation recommendation to review", "/hr/contracts", "hr.view", "hr.manage", "probation recommendation", "probation recommendations", "waiting for HR review"],
  PROBATION_DECISIONS: ["HR", "Probation decision required", "/hr/contracts", "hr.view", null, "probation decision", "probation decisions", "waiting for you"],
  SUCCESSORS: ["HR", "Successor nomination to approve", "/hr/succession", "succession.manage", "succession.manage", "successor nomination", "successor nominations", APPROVAL],

  TIME_ENTRIES: ["Operations", "Worked hours to approve", "/operations/time-entries", "operations.view", null, "time entry", "time entries", APPROVAL],
  MOVEMENTS: ["Operations", "Deployment change approval required", "/operations/movements", "operations.view", "movement.approve", "staff movement", "staff movements", APPROVAL],
  ROSTER_EXCEPTIONS: ["Operations", "Roster exception to decide", "/operations/roster-exceptions", "operations.view", "attendance.approve", "roster exception", "roster exceptions", YOURS],

  RULE_RELEASES: ["Bureau", "Statutory rule to verify", "/bureau/rules", "bureau.view", "rules.verify", "statutory rule", "statutory rules", "waiting for your verification"],

  MINIMUM_WAGE: ["Settings", "Minimum wage setting change", "/settings/minimum-wage", "payroll.view", null, "minimum wage setting change", "minimum wage setting changes", YOURS],
  ACTIVATIONS: ["Settings", "Feature activation approval required", "/compliance/activation", "policy.view", null, "feature activation request", "feature activation requests", YOURS],
  SUPPORT_ACCESS: ["Settings", "Support access request", "/settings/support-access", "support.access.manage", "support.access.manage", "support access request", "support access requests", YOURS],
} satisfies Record<string, Row>;

export type QueueKey = keyof typeof DEFS;

export const QUEUES: readonly QueueDef[] = (Object.entries(DEFS) as [QueueKey, Row][]).map(([key, [area, title, href, pagePerm, decidePerm, one, many, waiting]]) => ({
  key,
  area,
  title,
  href,
  pagePerm,
  decidePerm,
  noun: [one, many],
  waiting: waiting ?? YOURS,
}));

export interface Visibility {
  can: (p: Permission) => boolean;
  /** The company's modules and the person's plan allow this page (the same test the menu uses). */
  allowed: (href: string) => boolean;
}

/** The queues this person may both open and decide in. */
export function queuesFor(v: Visibility): QueueDef[] {
  return QUEUES.filter((q) => v.can(q.pagePerm) && (q.decidePerm === null || v.can(q.decidePerm)) && v.allowed(q.href));
}

export interface WaitingItem {
  key: QueueKey;
  href: string;
  count: number;
  /** Only for the data access queue: how many of the open ones are past their legal due date. */
  overdue: number;
  text: string;
}

/** "3 pay rate proposals waiting for your decision" (one: "1 pay rate proposal ..."); data requests add "2 overdue". */
export function waitingText(q: QueueDef, count: number, overdue = 0): string {
  const base = `${count} ${count === 1 ? q.noun[0] : q.noun[1]} ${q.waiting}`;
  return overdue > 0 ? `${base}, ${overdue} overdue` : base;
}

export function toItem(q: QueueDef, count: number, overdue = 0): WaitingItem {
  return { key: q.key, href: q.href, count, overdue, text: waitingText(q, count, overdue) };
}

/** Only queues with something in them are shown; the most urgent (overdue) first, then the largest. */
export function shown(items: WaitingItem[]): WaitingItem[] {
  return items
    .filter((i) => i.count > 0)
    .sort((a, b) => Number(b.overdue > 0) - Number(a.overdue > 0) || b.count - a.count || a.key.localeCompare(b.key));
}

/** One thing waiting, as the bell lists it. It carries a record's own number or dates, never an employee's name, an amount or an identifier. */
export interface InboxEntry {
  queue: QueueKey;
  id: string;
  title: string;
  area: QueueArea;
  reference: string | null;
  submittedBy: string | null;
  /** ISO time it started waiting, where the record keeps one. */
  since: string | null;
  href: string;
}

/** Newest first; records that keep no time go last. */
export function newestFirst(a: InboxEntry, b: InboxEntry): number {
  return (b.since ?? "").localeCompare(a.since ?? "") || a.queue.localeCompare(b.queue) || a.id.localeCompare(b.id);
}

/** The bell's badge: nothing for zero, and no wider than "99+". */
export function badgeText(total: number): string {
  if (total <= 0) return "";
  return total > 99 ? "99+" : String(total);
}
