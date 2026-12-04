import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { recordAttendance } from "@/server/services/operations";
import { approveAttendance, approveWaiting, attendanceApprovalState, listAttendanceForApproval, setAttendanceApprovalRequired } from "@/server/services/attendance-approval";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { isolatedOrg, uid } from "../helpers";

/**
 * What the attendance approval screens read and do (the second pull request of audit gaps G1 and G2): the list an approver works from, "approve everything waiting except my own", and the setting's state.
 * Each test has a company of its own, in the invented year 2087. Invented data only.
 */
const Y = 2087;
const entry = (w: AttendanceWorld, date: string, extra: Record<string, unknown> = {}, employeeId = w.emp.id) => ({ employeeId, beatId: w.beat.id, date, status: "PRESENT" as const, shift: "DAY" as const, ...extra });
const window = { from: `${Y}-08-01`, to: `${Y}-08-31` };

describe("the setting, as the screens read it", () => {
  it("is off and without a start date until an administrator switches it on", async () => {
    const w = await attendanceWorld(Y);
    expect(await attendanceApprovalState(w.admin.orgId)).toEqual({ required: false, from: null });
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-08-01`);
    expect(await attendanceApprovalState(w.admin.orgId)).toEqual({ required: true, from: `${Y}-08-01` });
  }, 90_000);
});

describe("the list an approver works from", () => {
  it("is for the people who hold the right to approve and nobody else", async () => {
    const w = await attendanceWorld(Y);
    for (const who of [w.ops, w.ops2, w.admin]) await expect(listAttendanceForApproval(who, window), who.role).resolves.toBeTruthy();
    for (const who of [w.hr, w.payroll, w.fin, w.auditor]) await expect(listAttendanceForApproval(who, window), who.role).rejects.toThrow();
  }, 90_000);

  it("shows waiting days by default with who recorded them and whether they are the viewer's own, filters by site, status and dates, and never shows another company's days", async () => {
    const w = await attendanceWorld(Y);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-08-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-08-03`), entry(w, `${Y}-08-04`), entry(w, `${Y}-08-05`, {}, w.emp2.id), entry(w, `${Y}-08-06`, { beatId: w.other.id })]);
    await approveAttendance(w.ops2, [(await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, employeeId: w.emp.id, date: d(`${Y}-08-03`) } })).id]);

    const mine = await listAttendanceForApproval(w.ops, window);
    expect(mine.rows).toHaveLength(3); // the approved day is not in the default (waiting) list
    expect(mine.rows.every((r) => r.approval === "WAITING" && r.recordedBy === w.ops.name && r.own === true)).toBe(true);
    const theirs = await listAttendanceForApproval(w.ops2, window);
    expect(theirs.rows.every((r) => r.own === false)).toBe(true);
    expect(theirs.rows.map((r) => r.date).sort()).toEqual([`${Y}-08-04`, `${Y}-08-05`, `${Y}-08-06`]);
    expect(theirs.rows[0]).toMatchObject({ employeeNumber: expect.any(String), name: expect.any(String), beatName: expect.any(String), clientName: w.client.name, locked: false });

    expect((await listAttendanceForApproval(w.ops2, { ...window, status: "APPROVED" })).rows.map((r) => r.date)).toEqual([`${Y}-08-03`]);
    expect((await listAttendanceForApproval(w.ops2, { ...window, status: "ALL" })).rows).toHaveLength(4);
    expect((await listAttendanceForApproval(w.ops2, { ...window, beatId: w.other.id })).rows.map((r) => r.date)).toEqual([`${Y}-08-06`]);
    expect((await listAttendanceForApproval(w.ops2, { from: `${Y}-08-05`, to: `${Y}-08-05` })).rows).toHaveLength(1);

    const t2 = await isolatedOrg();
    const stranger = await attendanceActor(t2.org.id, "COMPANY_ADMIN", uid());
    expect((await listAttendanceForApproval(stranger, { ...window, status: "ALL" })).rows).toEqual([]);
  }, 120_000);

  it("carries each day's history (the original of a corrected day, with who and why), and marks a day in a month whose payroll is approved as locked", async () => {
    const w = await attendanceWorld(Y);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-09-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-09-02`)]);
    await recordAttendance(w.ops, [entry(w, `${Y}-09-02`, { status: "ABSENT" })], "MANUAL", { reason: "Not at the post, per site log" });
    const rows = (await listAttendanceForApproval(w.ops2, { from: `${Y}-09-01`, to: `${Y}-09-30` })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].history).toHaveLength(1);
    expect(rows[0].history[0]).toMatchObject({ kind: "CORRECTION", reason: "Not at the post, per site log", changedBy: w.ops.name });
    expect(rows[0].history[0].before).toMatchObject({ attendanceStatus: "PRESENT" });
    expect(rows[0].history[0].after).toMatchObject({ attendanceStatus: "ABSENT" });

    await db.payrollPeriod.create({ data: { organizationId: w.admin.orgId, name: `September ${Y}`, year: Y, month: 9, startDate: d(`${Y}-09-01`), endDate: d(`${Y}-09-30`), status: "APPROVED" } });
    expect((await listAttendanceForApproval(w.ops2, { from: `${Y}-09-01`, to: `${Y}-09-30` })).rows[0].locked).toBe(true);
  }, 120_000);
});

describe("approve everything waiting, except what the approver recorded and what is in a closed month", () => {
  it("approves the others' days, leaves the approver's own and the closed month's days waiting, and says how many of each", async () => {
    const w = await attendanceWorld(Y);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-10-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-10-02`), entry(w, `${Y}-10-03`), entry(w, `${Y}-10-04`, {}, w.emp2.id)]);
    await recordAttendance(w.ops2, [entry(w, `${Y}-10-05`)]); // recorded by the approver
    await recordAttendance(w.ops, [entry(w, `${Y}-11-02`)]); // a month that then closes
    await db.payrollPeriod.create({ data: { organizationId: w.admin.orgId, name: `November ${Y}`, year: Y, month: 11, startDate: d(`${Y}-11-01`), endDate: d(`${Y}-11-30`), status: "LOCKED" } });

    await expect(approveWaiting(w.hr, { from: `${Y}-10-01`, to: `${Y}-11-30` })).rejects.toThrow();
    const r = await approveWaiting(w.ops2, { from: `${Y}-10-01`, to: `${Y}-11-30` });
    expect(r).toEqual({ approved: 3, skippedOwn: 1, skippedLocked: 1 });
    const status = async (date: string) => (await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, date: d(date) } })).approvalStatus;
    expect(await status(`${Y}-10-02`)).toBe("APPROVED");
    expect(await status(`${Y}-10-05`)).toBe("WAITING"); // the approver's own
    expect(await status(`${Y}-11-02`)).toBe("WAITING"); // closed month
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVED", userId: w.ops2.userId } })).toBe(1);
    // the same call again finds nothing left to approve
    expect(await approveWaiting(w.ops2, { from: `${Y}-10-01`, to: `${Y}-11-30` })).toEqual({ approved: 0, skippedOwn: 1, skippedLocked: 1 });
  }, 120_000);

  it("limits itself to one site when asked, and never touches another company", async () => {
    const w = await attendanceWorld(Y);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-12-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-12-02`), entry(w, `${Y}-12-03`, { beatId: w.other.id })]);
    const r = await approveWaiting(w.ops2, { from: `${Y}-12-01`, to: `${Y}-12-31`, beatId: w.other.id });
    expect(r.approved).toBe(1);
    expect((await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, date: d(`${Y}-12-02`) } })).approvalStatus).toBe("WAITING");

    const w2 = await attendanceWorld(Y);
    await setAttendanceApprovalRequired(w2.admin, true, `${Y}-12-01`);
    expect(await approveWaiting(w2.ops2, { from: `${Y}-12-01`, to: `${Y}-12-31` })).toEqual({ approved: 0, skippedOwn: 0, skippedLocked: 0 });
    expect((await db.workRegister.findFirstOrThrow({ where: { organizationId: w.admin.orgId, date: d(`${Y}-12-02`) } })).approvalStatus).toBe("WAITING");
  }, 150_000);
});
