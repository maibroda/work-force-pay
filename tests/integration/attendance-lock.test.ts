import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { decideLeave } from "@/server/services/leave";
import { recordAttendance, resolveMismatch } from "@/server/services/operations";
import { approveAttendance, setAttendanceApprovalRequired, unapproveAttendance } from "@/server/services/attendance-approval";
import { attendanceLockOverview, getAttendanceLockSetting, listAttendanceLocks, lockAttendancePeriod, setAttendanceLockEnabled, unlockAttendancePeriod } from "@/server/services/attendance-lock";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";

/**
 * D7 slice 2: the attendance-period lock. A client's attendance for a finished month is locked by an approver who did not record or correct it; while locked, that client's days
 * for that month cannot be added, corrected, approved, withdrawn or taken by leave. Nothing here changes pay or what any invoice says (slice 3 reads the lock). The month used is
 * October 2026 (finished: today is after it); November 2026 is a second finished month; the real current month is used for "not finished yet". Invented data only.
 */
const Y = 2026;
const OCT = "2026-10";
const NOV = "2026-11";
const day = (m: string, n: number) => `${m}-${String(n).padStart(2, "0")}`;

describe("attendance-period lock", () => {
  let w: AttendanceWorld;
  let locker: Awaited<ReturnType<typeof attendanceActor>>; // an approver who recorded nothing
  let client2: { id: string };
  let beat2: { id: string };

  const entry = (date: string, employeeId = w.emp.id, beatId = w.beat.id, status: "PRESENT" | "ABSENT" = "PRESENT") => ({ employeeId, beatId, date, status, shift: "DAY" as const });
  const rowOf = (date: string, employeeId = w.emp.id) => db.workRegister.findUniqueOrThrow({ where: { organizationId_employeeId_date: { organizationId: w.t.org.id, employeeId, date: d(date) } } });
  const lockOct = (who = locker, clientId = w.client.id) => lockAttendancePeriod(who, { clientId, month: OCT });
  const activeLocks = () => db.attendancePeriodLock.findMany({ where: { organizationId: w.t.org.id, releasedAt: null } });

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    locker = await attendanceActor(w.t.org.id, "OPERATIONS", w.tag, 3);
    // a second client with its own site, so "other clients are not affected" can be shown
    const c2 = await createClient(w.admin, { name: `Att Client Two ${w.tag}` });
    const k2 = await createContract(w.admin, { clientId: c2.id, name: `Att Contract Two ${w.tag}`, startDate: `${Y}-01-01`, defaultStructureId: w.contract.defaultStructureId!, operativeSharePct: 45 });
    await addContractRate(w.admin, { contractId: k2.id, categoryId: w.t.guardId, salaryStructureId: w.contract.defaultStructureId!, agreedRate: 150000, effectiveFrom: `${Y}-01-01` });
    beat2 = await createBeat(w.admin, { contractId: k2.id, name: `Att Site Two ${w.tag}`, approvedStrength: 5 });
    client2 = c2;
    await recordAttendance(w.ops, [entry(day(OCT, 5)), entry(day(OCT, 6)), entry(day(OCT, 5), w.emp2.id)]); // client one, October, recorded by ops
    await recordAttendance(w.ops, [entry(day(OCT, 7), w.emp2.id, beat2.id)]); // client two, October
    await recordAttendance(w.ops, [entry(day(NOV, 3))]); // client one, November
  }, 120_000);

  it("is off until an administrator switches it on; the switch needs the settings right and is audited with names of fields only; locking is refused while it is off", async () => {
    expect(await getAttendanceLockSetting(w.auditor)).toEqual({ enabled: false });
    await expect(lockOct()).rejects.toThrow(/not switched on/i);
    for (const who of [w.ops, w.hr, w.payroll, w.fin, w.auditor]) await expect(setAttendanceLockEnabled(who, true), who.role).rejects.toThrow();
    await setAttendanceLockEnabled(w.admin, true);
    expect(await getAttendanceLockSetting(w.auditor)).toEqual({ enabled: true });
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ATTENDANCE_LOCK_SWITCHED" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].newValue)).toContain("attendanceLockEnabled");
  });

  it("only someone who may approve attendance can lock; HR, payroll, finance and the auditor cannot", async () => {
    for (const who of [w.hr, w.payroll, w.fin, w.auditor]) await expect(lockOct(who), who.role).rejects.toThrow();
    expect(await activeLocks()).toHaveLength(0);
  });

  it("the person who recorded or corrected any of that client's days in the month cannot lock it", async () => {
    await expect(lockOct(w.ops)).rejects.toThrow(/recorded or corrected/i);
    await recordAttendance(w.ops2, [entry(day(OCT, 6), w.emp.id, w.beat.id, "ABSENT")]); // ops2 corrects one day; the correction is theirs now
    await expect(lockOct(w.ops2)).rejects.toThrow(/recorded or corrected/i);
    await recordAttendance(w.ops, [entry(day(OCT, 6))]); // put it back, so ops recorded again
    expect(await activeLocks()).toHaveLength(0);
  });

  it("a month that has not finished, and a month with nothing recorded, cannot be locked", async () => {
    const now = new Date(Date.now() + 3_600_000); // Nigerian time is one hour ahead of UTC
    const thisMonth = now.toISOString().slice(0, 7);
    await expect(lockAttendancePeriod(locker, { clientId: w.client.id, month: thisMonth })).rejects.toThrow(/not finished/i);
    await expect(lockAttendancePeriod(locker, { clientId: w.client.id, month: "2026-09" })).rejects.toThrow(/nothing recorded|no attendance/i);
    await expect(lockAttendancePeriod(locker, { clientId: w.client.id, month: "2026-13" })).rejects.toThrow();
    expect(await activeLocks()).toHaveLength(0);
  });

  it("days still waiting for approval stop the lock, and say how many", async () => {
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-10-01`); // every October day now waits
    await expect(lockOct()).rejects.toThrow(/waiting for approval/i);
    const rows = await db.workRegister.findMany({ where: { organizationId: w.t.org.id, clientId: w.client.id, date: { gte: d(`${OCT}-01`), lte: d(`${OCT}-31`) } } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.approvalStatus === "WAITING")).toBe(true);
    await approveAttendance(locker, rows.map((r) => r.id)); // locker did not record these, so may approve them
    expect(await activeLocks()).toHaveLength(0);
  });

  it("locks a client's month (once) and records who, when and how many days; the audit entry carries ids and counts, not people", async () => {
    const lock = await lockOct();
    expect(lock).toMatchObject({ clientId: w.client.id, month: OCT, lockedByUserId: locker.userId });
    expect(lock.dayCount).toBe(3);
    await expect(lockOct()).rejects.toThrow(/already locked/i);
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ATTENDANCE_PERIOD_LOCKED" } });
    expect(audit).toHaveLength(1);
    const text = JSON.stringify([audit[0].newValue, audit[0].entityId]);
    expect(text).toContain(OCT);
    expect(text).not.toContain(locker.name);
    expect(await activeLocks()).toHaveLength(1);
  });

  it("the database itself allows only one live lock for a client and month", async () => {
    const [row] = await activeLocks();
    await expect(db.attendancePeriodLock.create({ data: { organizationId: row.organizationId, clientId: row.clientId, month: row.month, lockedBy: "x", lockedByUserId: locker.userId, dayCount: 1 } })).rejects.toThrow();
  });

  it("a locked client-month refuses new days, corrections, approval changes and a correction of the site; the original stays as it was", async () => {
    await expect(recordAttendance(w.ops, [entry(day(OCT, 8))])).rejects.toThrow(/locked/i); // a new day
    await expect(recordAttendance(w.ops, [entry(day(OCT, 5), w.emp.id, w.beat.id, "ABSENT")])).rejects.toThrow(/locked/i); // a correction
    await expect(recordAttendance(w.ops, [entry(day(OCT, 5), w.emp.id, beat2.id)])).rejects.toThrow(/locked/i); // moving a locked day to another client
    const id = (await rowOf(day(OCT, 5))).id;
    await expect(unapproveAttendance(locker, [id], "Wrong day")).rejects.toThrow(/locked/i);
    expect((await rowOf(day(OCT, 5))).attendanceStatus).toBe("PRESENT");
    expect((await rowOf(day(OCT, 5))).approvalStatus).toBe("APPROVED");
  }, 60_000);

  it("a location exception on a locked day cannot be corrected to another site either", async () => {
    const r = await rowOf(day(OCT, 5), w.emp2.id);
    await db.workRegister.update({ where: { id: r.id }, data: { locationMismatch: true } });
    await expect(resolveMismatch(w.ops2, { workRegisterId: r.id, action: "CORRECT_TO_ASSIGNED_BEAT", note: "Typing error at the site" })).rejects.toThrow(/locked/i);
    await db.workRegister.update({ where: { id: r.id }, data: { locationMismatch: false } });
  });

  it("approved leave that falls in a locked client-month cannot be added to it", async () => {
    const req = await db.leaveRequest.create({
      data: { organizationId: w.t.org.id, employeeId: w.emp.id, cycleStart: d(`${Y}-01-01`), cycleEnd: d(`${Y}-12-31`), startDate: d(day(OCT, 12)), endDate: d(day(OCT, 13)), workingDays: 2, requestedBy: "Test" },
    });
    await expect(decideLeave(w.hr, req.id, "APPROVED", "Agreed")).rejects.toThrow(/locked/i);
    expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("PENDING");
    expect(await db.workRegister.count({ where: { organizationId: w.t.org.id, employeeId: w.emp.id, date: d(day(OCT, 12)) } })).toBe(0);
  });

  it("other months of the same client, and the same month of another client, are not affected", async () => {
    await recordAttendance(w.ops, [entry(day(NOV, 4))]); // November, same client
    await recordAttendance(w.ops, [entry(day(OCT, 9), w.emp2.id, beat2.id)]); // October, the other client
    expect((await rowOf(day(NOV, 4))).attendanceStatus).toBe("PRESENT");
    expect((await rowOf(day(OCT, 9), w.emp2.id)).clientId).toBe(client2.id);
  });

  it("the overview shows each client's days, how many are waiting, and the lock", async () => {
    const o = await attendanceLockOverview(w.auditor, OCT);
    const one = o.clients.find((c) => c.clientId === w.client.id)!;
    const two = o.clients.find((c) => c.clientId === client2.id)!;
    expect(one).toMatchObject({ days: 3, waiting: 0, ended: true });
    expect(one.lock).toMatchObject({ lockedByUserId: locker.userId });
    expect(two.lock).toBeNull();
    expect(two.days).toBeGreaterThanOrEqual(2);
    const list = await listAttendanceLocks(w.auditor, { month: OCT });
    expect(list.map((l) => l.clientId)).toEqual([w.client.id]);
  });

  it("unlocking needs a reason and someone who may approve; it is audited, kept in the history, and lifts the block", async () => {
    const [lock] = await activeLocks();
    await expect(unlockAttendancePeriod(w.fin, lock.id, "Client sent a correction")).rejects.toThrow();
    await expect(unlockAttendancePeriod(locker, lock.id, " ")).rejects.toThrow(/reason/i);
    expect(await activeLocks()).toHaveLength(1);
    await unlockAttendancePeriod(locker, lock.id, "Client sent a correction");
    expect(await activeLocks()).toHaveLength(0);
    const kept = await db.attendancePeriodLock.findUniqueOrThrow({ where: { id: lock.id } });
    expect(kept).toMatchObject({ releasedByUserId: locker.userId, releaseReason: "Client sent a correction" });
    expect(kept.releasedAt).not.toBeNull();
    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ATTENDANCE_PERIOD_UNLOCKED" } });
    expect(audit).toHaveLength(1);
    expect(audit[0].reason).toBe("Client sent a correction");
    await recordAttendance(w.ops, [entry(day(OCT, 8))]); // allowed again
    await approveAttendance(locker, [(await rowOf(day(OCT, 8))).id]); // approval is required in this company, so the new day waits until approved
    await expect(unlockAttendancePeriod(locker, lock.id, "Again")).rejects.toThrow(/already/i);
  }, 60_000);

  it("a month can be locked again after it was unlocked, and the history keeps both locks", async () => {
    await lockOct();
    const all = await db.attendancePeriodLock.findMany({ where: { organizationId: w.t.org.id, clientId: w.client.id, month: d(`${OCT}-01`) } });
    expect(all).toHaveLength(2);
    expect(all.filter((l) => l.releasedAt === null)).toHaveLength(1);
  });

  it("a lock record cannot be deleted or rewritten; only released once, with a reason", async () => {
    const [live] = await activeLocks();
    await expect(db.attendancePeriodLock.delete({ where: { id: live.id } })).rejects.toThrow();
    await expect(db.attendancePeriodLock.update({ where: { id: live.id }, data: { dayCount: 99 } })).rejects.toThrow();
    await expect(db.attendancePeriodLock.update({ where: { id: live.id }, data: { releasedAt: new Date() } })).rejects.toThrow(); // released without who and why
    const released = (await db.attendancePeriodLock.findMany({ where: { organizationId: w.t.org.id, releasedAt: { not: null } } }))[0];
    await expect(db.attendancePeriodLock.update({ where: { id: released.id }, data: { releaseReason: "Changed my mind" } })).rejects.toThrow(); // a release is not rewritten
  });

  it("switching the control off does not lift a live lock, and a new lock cannot be made while it is off", async () => {
    await setAttendanceLockEnabled(w.admin, false);
    await expect(recordAttendance(w.ops, [entry(day(OCT, 10))])).rejects.toThrow(/locked/i);
    await expect(lockAttendancePeriod(locker, { clientId: w.client.id, month: NOV })).rejects.toThrow(/not switched on/i);
    await setAttendanceLockEnabled(w.admin, true);
  });

  it("another company can neither see nor lock this company's client, and its own locks do not touch ours", async () => {
    const other = await attendanceWorld(Y);
    const outsider = await attendanceActor(other.t.org.id, "OPERATIONS", other.tag, 3);
    await setAttendanceLockEnabled(other.admin, true);
    await expect(lockAttendancePeriod(outsider, { clientId: w.client.id, month: OCT })).rejects.toThrow(/not found/i);
    await expect(unlockAttendancePeriod(outsider, (await activeLocks())[0].id, "Not mine to lift")).rejects.toThrow(/not found/i);
    expect(await listAttendanceLocks(other.auditor, { month: OCT })).toEqual([]);
    expect((await attendanceLockOverview(other.auditor, OCT)).clients.every((c) => c.clientId !== w.client.id)).toBe(true);
    await recordAttendance(other.ops, [{ employeeId: other.emp.id, beatId: other.beat.id, date: day(OCT, 5), status: "PRESENT", shift: "DAY" }]); // theirs is free to record
    // turning attendance approval on later does not send a locked client-month's days back to waiting
    const lock = await lockAttendancePeriod(outsider, { clientId: other.client.id, month: OCT });
    expect(lock.dayCount).toBe(1);
    await setAttendanceApprovalRequired(other.admin, true, `${Y}-10-01`);
    expect((await db.workRegister.findFirstOrThrow({ where: { organizationId: other.t.org.id, employeeId: other.emp.id, date: d(day(OCT, 5)) } })).approvalStatus).toBe("NOT_REQUIRED");
    expect(await activeLocks()).toHaveLength(1);
  }, 120_000);
});
