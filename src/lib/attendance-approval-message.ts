const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** What the approver is told after "approve everything waiting": how many days were approved, how many were left and why, and, if the safety limit stopped a very large approval, how many it did not reach. */
export function approveWaitingMessage(r: { approved: number; skippedOwn: number; skippedLocked: number; notReached?: number }): string {
  const left = [r.skippedOwn ? `${r.skippedOwn} you recorded yourself` : "", r.skippedLocked ? `${r.skippedLocked} in a month whose payroll is closed` : ""].filter(Boolean);
  const more = r.notReached ? ` ${r.notReached} more ${plural(r.notReached, "day was", "days were")} not reached because this is a very large approval: run it again to carry on.` : "";
  return `${r.approved} ${plural(r.approved, "day", "days")} approved${left.length ? `; left waiting: ${left.join(" and ")}` : ""}.${more}`;
}
