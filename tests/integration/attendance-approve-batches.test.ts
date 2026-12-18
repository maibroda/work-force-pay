import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { recordAttendance } from "@/server/services/operations";
import { approveWaiting, setAttendanceApprovalRequired } from "@/server/services/attendance-approval";
import { attendanceWorld, type AttendanceWorld } from "../attendance-fixture";

/**
 * docs/plans/unordered-reads-fixes.md (answer 3): "approve everything waiting" used to read at most 5,000 waiting days, in no order, and report "approved N" without saying more were waiting.
 * It now works through the waiting days in batches, in a stable order (date, then id), until none are left, and with a safety limit says plainly how many it did not reach. The batch size and
 * the limit are options so the test can use small numbers. Each test has a company of its own, in the invented year 2089. Invented data only.
 */
const Y = 2089;
const entry = (w: AttendanceWorld, date: string, employeeId = w.emp.id) => ({ employeeId, beatId: w.beat.id, date, status: "PRESENT" as const, shift: "DAY" as const });
const statusOn = async (w: AttendanceWorld, date: string) => (await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, date: d(date) } })).approvalStatus;

/** Seven waiting days in March by someone else (the 2nd to 6th), one the approver recorded (the 7th), and one in April, a month that then closes. */
async function world() {
  const w = await attendanceWorld(Y);
  await setAttendanceApprovalRequired(w.admin, true, `${Y}-03-01`);
  await recordAttendance(w.ops, [2, 3, 4, 5, 6].map((n) => entry(w, `${Y}-03-0${n}`)));
  await recordAttendance(w.ops2, [entry(w, `${Y}-03-07`)]); // recorded by the approver
  await recordAttendance(w.ops, [entry(w, `${Y}-04-02`)]);
  await db.payrollPeriod.create({ data: { organizationId: w.admin.orgId, name: `April ${Y}`, year: Y, month: 4, startDate: d(`${Y}-04-01`), endDate: d(`${Y}-04-30`), status: "LOCKED" } });
  return w;
}
const range = { from: `${Y}-03-01`, to: `${Y}-04-30` };

describe("approve everything waiting, in batches", () => {
  it("with more waiting days than one batch (2 at a time), approves every eligible day, skips the approver's own and the closed month, and counts them right", async () => {
    const w = await world();
    const r = await approveWaiting(w.ops2, range, { batchSize: 2 });
    expect(r).toEqual({ approved: 5, skippedOwn: 1, skippedLocked: 1 });
    for (const n of [2, 3, 4, 5, 6]) expect(await statusOn(w, `${Y}-03-0${n}`)).toBe("APPROVED");
    expect(await statusOn(w, `${Y}-03-07`)).toBe("WAITING"); // the approver's own
    expect(await statusOn(w, `${Y}-04-02`)).toBe("WAITING"); // closed month
    // one audit entry per batch of approved days, none for skipped ones
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVED", userId: w.ops2.userId } })).toBe(3);
    // a second call finds nothing more to approve
    expect(await approveWaiting(w.ops2, range, { batchSize: 2 })).toEqual({ approved: 0, skippedOwn: 1, skippedLocked: 1 });
  }, 150_000);

  it("gives the same answer whatever the batch size (1, 3 and the default)", async () => {
    const answers = [];
    for (const batchSize of [1, 3, undefined]) {
      const w = await world();
      answers.push(await approveWaiting(w.ops2, range, batchSize ? { batchSize } : undefined));
    }
    expect(answers).toEqual([{ approved: 5, skippedOwn: 1, skippedLocked: 1 }, { approved: 5, skippedOwn: 1, skippedLocked: 1 }, { approved: 5, skippedOwn: 1, skippedLocked: 1 }]);
  }, 240_000);

  it("stops at the safety limit and says how many waiting days it did not reach; it works through the earliest days first", async () => {
    const w = await world();
    const r = await approveWaiting(w.ops2, range, { batchSize: 2, maxBatches: 1 });
    expect(r).toEqual({ approved: 2, skippedOwn: 0, skippedLocked: 0, notReached: 5 });
    expect(await statusOn(w, `${Y}-03-02`)).toBe("APPROVED");
    expect(await statusOn(w, `${Y}-03-03`)).toBe("APPROVED");
    expect(await statusOn(w, `${Y}-03-04`)).toBe("WAITING");
    // running it again carries on and finishes
    expect(await approveWaiting(w.ops2, range, { batchSize: 2 })).toEqual({ approved: 3, skippedOwn: 1, skippedLocked: 1 });
  }, 150_000);

  it("never touches another company's waiting days", async () => {
    const w = await world();
    const other = await world();
    await approveWaiting(w.ops2, range, { batchSize: 2 });
    expect(await statusOn(other, `${Y}-03-02`)).toBe("WAITING");
    expect(await db.workRegister.count({ where: { organizationId: other.admin.orgId, approvalStatus: "APPROVED" } })).toBe(0);
  }, 200_000);
});
