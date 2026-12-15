import type { Permission } from "./auth/permissions";

/**
 * "What needs you" (docs/plans/navigation-and-home.md): the queues that are waiting on the signed-in person, shown at the top of the dashboard. Pure: which queues apply to a person and how
 * each is worded. The counts come from src/server/services/waiting-on-me.ts, which applies the same separation rule each queue applies when it is decided, so a person is never shown (or
 * counted for) something they are barred from deciding. Nothing here grants access: every link goes to a page that checks permission and module itself.
 */
export type QueueKey = "ATTENDANCE" | "PAY_RATES" | "DETAIL_CHANGES" | "TRAINING" | "DATA_REQUESTS";

export interface QueueDef {
  key: QueueKey;
  /** The page the link opens. */
  href: string;
  /** What it takes to OPEN that page (the same permission its page asks for). */
  pagePerm: Permission;
  /** What it takes to DECIDE an item in it (the permission its decision asks for). Both are needed before the queue is shown. */
  decidePerm: Permission;
  /** The thing counted, singular and plural. */
  noun: [string, string];
  /** How the count is worded after the number. */
  waiting: string;
}

export const QUEUES: readonly QueueDef[] = [
  { key: "ATTENDANCE", href: "/operations/attendance-approval", pagePerm: "attendance.approve", decidePerm: "attendance.approve", noun: ["attendance day", "attendance days"], waiting: "waiting for your approval" },
  { key: "PAY_RATES", href: "/employees/pay-rates", pagePerm: "override.manage", decidePerm: "payrate.approve", noun: ["pay rate proposal", "pay rate proposals"], waiting: "waiting for your decision" },
  { key: "DETAIL_CHANGES", href: "/employees/change-requests", pagePerm: "employee.sensitive", decidePerm: "employee.approve", noun: ["bank, tax or pension change request", "bank, tax or pension change requests"], waiting: "waiting for your decision" },
  { key: "TRAINING", href: "/hr/training-requests", pagePerm: "hr.view", decidePerm: "hr.manage", noun: ["training request", "training requests"], waiting: "waiting for HR to decide" },
  { key: "DATA_REQUESTS", href: "/hr/data-requests", pagePerm: "hr.view", decidePerm: "hr.manage", noun: ["data access request", "data access requests"], waiting: "open" },
];

export interface Visibility {
  can: (p: Permission) => boolean;
  /** The company's modules and the person's plan allow this page (the same test the menu uses). */
  allowed: (href: string) => boolean;
}

/** The queues this person may both open and decide in. */
export function queuesFor(v: Visibility): QueueDef[] {
  return QUEUES.filter((q) => v.can(q.pagePerm) && v.can(q.decidePerm) && v.allowed(q.href));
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
