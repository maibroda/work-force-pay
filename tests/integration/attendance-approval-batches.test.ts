import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { recordAttendance } from "@/server/services/operations";
import { approveWaiting, setAttendanceApprovalRequired } from "@/server/services/attendance-approval";
import { attendanceWorld, type AttendanceWorld } from "../attendance-fixture";

/**
 * docs/plans/unordered-reads-fixes.md, part B: "approve everything waiting" used to read at most 5,000 waiting days in no order, approve those it could, and say "approved N" without saying that more
 * days were still waiting. It now carries on in batches, in a fixed order (date, then id), until none are left, and stops at a safety limit with a plain count of the days it did not reach. The batch
 * size and the limit are passed in here so a handful of days exercises it. Each test has a company of its own, in the invented year 2086. Invented data only.
 */
const Y = 2086;
const entry = (w: AttendanceWorld, date: string, employeeId = w.emp.id) => ({ employeeId, beatId: w.beat.id, date, status: "PRESENT" as const, shift: "DAY" as const, source: "MANUAL" as const });
const day = (n: number) => `${Y}-10-${String(n).padStart(2, "0")}`;
const status = async (w: AttendanceWorld, date: string, employeeId = w.emp.id) =>
  (await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, employeeId, date: d(date) } })).approvalStatus;
const range = { from: `${Y}-10-01`, to: `${Y}-11-30` };

async function world(opts: { ownFirst?: number } = {}) {
  const w = await attendanceWorld(Y);
  await setAttendanceApprovalRequired(w.admin, true, `${Y}-10-01`);
  // days 1..opts.ownFirst are recorded by the approver (they can never be approved by them); the rest by the other Operations user
  const own = opts.ownFirst ?? 0;
  if (own) await recordAttendance(w.ops2, Array.from({ length: own }, (_, i) => entry(w, day(i + 1))));
  await recordAttendance(w.ops, Array.from({ length: 7 }, (_, i) => entry(w, day(own + i + 1))));
  await recordAttendance(w.ops, [entry(w, day(own + 8), w.emp2.id)]);
  return w;
}

describe("bulk approval carries on past one batch", () => {
  it("approves every eligible day when there are more than one batch of them (batch size 3, eight days)", async () => {
    const w = await world();
    const r = await approveWaiting(w.ops2, range, { batchSize: 3, maxBatches: 40 });
    expect(r).toEqual({ approved: 8, skippedOwn: 0, skippedLocked: 0 });
    for (let i = 1; i <= 7; i++) expect(await status(w, day(i))).toBe("APPROVED");
    expect(await status(w, day(8), w.emp2.id)).toBe("APPROVED");
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVED", userId: w.ops2.userId } })).toBeGreaterThan(0);
  }, 150_000);

  it("a second call finds nothing left to approve", async () => {
    const w = await world();
    await approveWaiting(w.ops2, range, { batchSize: 3, maxBatches: 40 });
    expect(await approveWaiting(w.ops2, range, { batchSize: 3, maxBatches: 40 })).toEqual({ approved: 0, skippedOwn: 0, skippedLocked: 0 });
  }, 150_000);

  it("still skips the approver's own days and closed months, counts add up, and does not stall when a whole batch is days it must skip (batch size 2, first four days the approver's own)", async () => {
    const w = await world({ ownFirst: 4 });
    await recordAttendance(w.ops, [entry(w, `${Y}-11-05`)]); // a month that then closes
    await db.payrollPeriod.create({ data: { organizationId: w.admin.orgId, name: `November ${Y}`, year: Y, month: 11, startDate: d(`${Y}-11-01`), endDate: d(`${Y}-11-30`), status: "LOCKED" } });
    const r = await approveWaiting(w.ops2, range, { batchSize: 2, maxBatches: 40 });
    expect(r).toEqual({ approved: 8, skippedOwn: 4, skippedLocked: 1 });
    for (let i = 1; i <= 4; i++) expect(await status(w, day(i))).toBe("WAITING");
    expect(await status(w, `${Y}-11-05`)).toBe("WAITING");
    for (let i = 5; i <= 11; i++) expect(await status(w, day(i))).toBe("APPROVED");
    expect(await approveWaiting(w.ops2, range, { batchSize: 2, maxBatches: 40 })).toEqual({ approved: 0, skippedOwn: 4, skippedLocked: 1 });
  }, 200_000);

  it("stops at the safety limit and says how many days it did not reach (batch size 3, two batches, eight days: six approved, two left)", async () => {
    const w = await world();
    const r = await approveWaiting(w.ops2, range, { batchSize: 3, maxBatches: 2 });
    expect(r).toEqual({ approved: 6, skippedOwn: 0, skippedLocked: 0, notReached: 2 });
    // the next call carries on from where the waiting days are and finishes the job
    expect(await approveWaiting(w.ops2, range, { batchSize: 3, maxBatches: 2 })).toEqual({ approved: 2, skippedOwn: 0, skippedLocked: 0 });
  }, 150_000);

  it("takes the days in a fixed order: the earliest days are approved first when the limit stops it", async () => {
    const w = await world();
    await approveWaiting(w.ops2, range, { batchSize: 2, maxBatches: 1 });
    expect(await status(w, day(1))).toBe("APPROVED");
    expect(await status(w, day(2))).toBe("APPROVED");
    expect(await status(w, day(3))).toBe("WAITING");
  }, 150_000);
});
