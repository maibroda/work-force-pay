import type { Ctx } from "@/lib/auth/context";
import { canCtx } from "@/lib/hr-functions";
import { pageAllowed } from "@/lib/entitlements/guard";
import { queuesFor, shown, toItem, type QueueKey, type WaitingItem } from "@/lib/waiting";
import { db } from "./_base";
import { attendanceApprovalState } from "./attendance-approval";
import { todayUtc } from "./hr-policy";

/**
 * WHAT NEEDS YOU (docs/plans/navigation-and-home.md): for the signed-in person, how many items are waiting on THEM in each queue they may open and decide in. READ-ONLY: it counts rows and
 * writes nothing, reads no names, amounts or identifiers, and records no sensitive access. Every count is limited to the person's own company and applies the same separation rule the queue
 * applies when an item is decided, so nothing is counted that the person would be refused for:
 *   attendance days  : not the days you recorded or last corrected (attendance-approval.ts, sameRecorder)
 *   pay rate proposals: not your own proposal, and not one about your own pay (pay-rate-proposals.ts, approvePayRate)
 *   detail changes   : not the one you asked for, and not about your own details (change-requests.ts, decide)
 *   training requests: not the one you made (training-evaluation.ts, requesterConflict)
 *   data access      : every open one (there is no separation rule); the overdue ones are counted too
 */
export async function waitingOnMe(ctx: Ctx): Promise<WaitingItem[]> {
  const queues = queuesFor({ can: (p) => canCtx(ctx, p), allowed: (href) => pageAllowed(ctx.entitlements, href) });
  const orgId = ctx.orgId;
  const me = ctx.userId;
  const myEmployee = ctx.employeeId;
  const items: WaitingItem[] = [];
  for (const q of queues) {
    const key: QueueKey = q.key;
    if (key === "ATTENDANCE") {
      // only while the company has switched approval on; a day is "yours" if you recorded it (by user id, or by name for older rows that have no id)
      if (!(await attendanceApprovalState(orgId)).required) continue;
      const waiting = { organizationId: orgId, approvalStatus: "WAITING" as const };
      const [all, mine] = await Promise.all([
        db.workRegister.count({ where: waiting }),
        db.workRegister.count({ where: { ...waiting, OR: [{ recordedByUserId: me }, { recordedByUserId: null, recordedBy: ctx.name }] } }),
      ]);
      items.push(toItem(q, all - mine));
    } else if (key === "PAY_RATES") {
      const n = await db.payRateProposal.count({ where: { organizationId: orgId, status: "PENDING", proposedByUserId: { not: me }, ...(myEmployee ? { employeeId: { not: myEmployee } } : {}) } });
      items.push(toItem(q, n));
    } else if (key === "DETAIL_CHANGES") {
      const n = await db.employeeChangeRequest.count({ where: { organizationId: orgId, status: "PENDING", requestedByUserId: { not: me }, ...(myEmployee ? { employeeId: { not: myEmployee } } : {}) } });
      items.push(toItem(q, n));
    } else if (key === "TRAINING") {
      const n = await db.trainingRequest.count({ where: { organizationId: orgId, status: "REQUESTED", requestedByUserId: { not: me } } });
      items.push(toItem(q, n));
    } else if (key === "DATA_REQUESTS") {
      const open = { organizationId: orgId, status: "OPEN" as const };
      const [n, overdue] = await Promise.all([db.dataAccessRequest.count({ where: open }), db.dataAccessRequest.count({ where: { ...open, dueOn: { lt: todayUtc() } } })]);
      items.push(toItem(q, n, overdue));
    }
  }
  return shown(items);
}
