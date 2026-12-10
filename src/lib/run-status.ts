import type { RunStatus } from "@prisma/client";

/**
 * The statuses a payroll run moves through, in order, and the ONE place that says which of them count as
 * "calculated or later", "approved or later" and "posted (locked or later)".
 *
 * Why this exists: more than twenty places used to spell a list such as ["LOCKED", "PAID"] by hand, each meaning "a run that
 * is posted". Adding a status after Locked (Reconciled, Archived) would have dropped those runs from payslips, the ledger,
 * billing, bank payment files, profitability and the period close, with no error. Now a new status is added HERE, in its
 * place in the order, and every report that means "locked or later" picks it up.
 *
 * Statuses OUTSIDE the order are runs that left the lifecycle (SUPERSEDED: replaced by another run). They are in none of the
 * "from" sets and rank -1.
 *
 * This is about the payroll RUN. The pay PERIOD has its own status (with CLOSED) and is not touched here.
 */
export const RUN_LIFECYCLE = ["DRAFT", "CALCULATED", "REVIEWED", "PENDING_APPROVAL", "APPROVED", "LOCKED", "PAID", "RECONCILED", "ARCHIVED"] as const satisfies readonly RunStatus[];
export const RUN_OUTSIDE_LIFECYCLE = ["SUPERSEDED"] as const satisfies readonly RunStatus[];

// If the RunStatus enum gains a value that is in neither list above, this line stops compiling: classify the new status.
type Unclassified = Exclude<RunStatus, (typeof RUN_LIFECYCLE)[number] | (typeof RUN_OUTSIDE_LIFECYCLE)[number]>;
const _everyStatusIsClassified: [Unclassified] extends [never] ? true : never = true;
void _everyStatusIsClassified;

/**
 * What people see. Plain words, and never "Approved" before a named person approved: a payroll awaiting approval says so, and a locked one says it
 * is approved and posted. Complete on purpose: a status added to the database without a label here does not compile.
 */
export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  DRAFT: "Draft",
  CALCULATED: "Calculated",
  REVIEWED: "Reviewed",
  PENDING_APPROVAL: "Awaiting approval",
  APPROVED: "Approved",
  LOCKED: "Approved and posted",
  PAID: "Paid",
  RECONCILED: "Reconciled",
  ARCHIVED: "Archived",
  SUPERSEDED: "Superseded",
};
export const runStatusLabel = (status: string): string => (RUN_STATUS_LABEL as Record<string, string>)[status] ?? status.replace(/_/g, " ").toLowerCase();

/** The points in the lifecycle that the app asks "is it at least this far?" about. */
export type RunMilestone = "CALCULATED" | "APPROVED" | "LOCKED";

/** The same operations over any order, so the effect of adding a status can be tested without changing the real one. */
export function makeRunStatusSets<S extends string>(order: readonly S[]) {
  return {
    rank: (status: string) => order.indexOf(status as S),
    /** The milestone and every status after it, in order. */
    from: (milestone: RunMilestone & S): S[] => order.slice(order.indexOf(milestone)),
    /** Every status before the milestone, in order. */
    before: (milestone: RunMilestone & S): S[] => order.slice(0, order.indexOf(milestone)),
  };
}

const sets = makeRunStatusSets<RunStatus>(RUN_LIFECYCLE);

/** Position in the lifecycle; -1 for a status outside it (a superseded run). */
export const runStatusRank = (status: string): number => sets.rank(status);

/** The milestone and every status after it: use inside a Prisma `status: { in: ... }`. "LOCKED" gives the posted runs. */
export const runStatusesFrom = (milestone: RunMilestone): RunStatus[] => sets.from(milestone);

/** Every status before the milestone: payroll still in preparation or awaiting lock. */
export const runStatusesBefore = (milestone: RunMilestone): RunStatus[] => sets.before(milestone);

/** Has this run reached the milestone? False for a status outside the lifecycle. */
export const isRunFrom = (status: string, milestone: RunMilestone): boolean => runStatusRank(status) >= runStatusRank(milestone);
