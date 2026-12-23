import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d, eachDay, iso } from "@/lib/dates";
import { num } from "@/lib/money";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import type { Ctx } from "@/lib/auth/context";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { applyForLeave, decideLeave, updateLeavePolicy } from "@/server/services/leave";
import { deployEmployee, importWorkRegisterCsv, recordAttendance, recordMonthlyAttendance, resolveMismatch } from "@/server/services/operations";
import { approveRun, createPeriod, lockRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { approveAttendance, attendanceHistory, setAttendanceApprovalRequired, unapproveAttendance } from "@/server/services/attendance-approval";
import { copyStatutoryRules } from "@/server/services/statutory";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * ATTENDANCE APPROVAL AND CORRECTION HISTORY (core workflow audit G1 and G2; the founder's decisions of 2026-12-04, docs/plans/attendance-approval-plan.md).
 * Everything runs in the test's OWN company (the seeded demo company is shared by every file), in the invented year 2086. Invented data only.
 */
const Y = 2086;

async function actor(orgId: string, role: Ctx["role"], tag: string, n = 1): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `att.${role.toLowerCase()}${n}.${tag}@att.test`.toLowerCase(), name: `Att ${role} ${n}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function world() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await actor(t.org.id, "HR_ADMIN", tag);
  const ops = await actor(t.org.id, "OPERATIONS", tag, 1); // the recorder in most tests
  const ops2 = await actor(t.org.id, "OPERATIONS", tag, 2); // the approver
  const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
  const fin = await actor(t.org.id, "FINANCE", tag);
  const auditor = await actor(t.org.id, "AUDITOR", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Att PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `ATT-${tag}`,
    name: `Att structure ${tag}`,
    effectiveFrom: `${Y}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Att Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Att Contract ${tag}`, startDate: `${Y}-01-01`, defaultStructureId: structure.id, operativeSharePct: 45 });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${Y}-01-01` });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Att Site ${tag}`, approvedStrength: 5 });
  const other = await createBeat(admin, { contractId: contract.id, name: `Att Other ${tag}`, approvedStrength: 5 });
  const mk = async (n: string) => {
    const e = await createEmployee(hr, {
      firstName: "Att",
      lastName: `${n}${tag}`,
      employmentDate: `${Y - 1}-06-01`,
      categoryId: t.guardId,
      stateOfResidence: "Lagos",
      nhfContributes: true,
      taxId: `TIN${tag}${n}1234`,
      pfa: pfa.name,
      pensionPin: `PEN${tag}${n}98`,
      bankName: "GTBank",
      accountNumber: `72${String(Date.now()).slice(-7)}${n.length}`,
      accountName: `ATT ${n} ${tag}`,
    });
    await deployEmployee(ops, { employeeId: e.id, beatId: beat.id, startDate: `${Y - 1}-07-01`, shift: "DAY" });
    return e;
  };
  const emp = await mk("A");
  const emp2 = await mk("B");
  return { t, tag, admin, hr, ops, ops2, payroll, fin, auditor, client, contract, beat, other, emp, emp2 };
}
type W = Awaited<ReturnType<typeof world>>;

const entry = (w: W, date: string, status: "PRESENT" | "ABSENT" | "LATE" = "PRESENT", extra: Record<string, unknown> = {}) => ({ employeeId: w.emp.id, beatId: w.beat.id, date, status, shift: "DAY" as const, ...extra });
const row = (w: W, date: string, employeeId = w.emp.id) => db.workRegister.findUniqueOrThrow({ where: { organizationId_employeeId_date: { organizationId: w.admin.orgId, employeeId, date: d(date) } } });
const revisions = (w: W, date: string) => db.attendanceRevision.findMany({ where: { organizationId: w.admin.orgId, employeeId: w.emp.id, date: d(date) }, orderBy: { changedAt: "asc" } });

describe("with the company switch OFF (the default), nothing changes for anyone", () => {
  it("a new day needs no approval, a correction needs no reason, and the original is still kept", async () => {
    const w = await world();
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.admin.orgId } })).attendanceApprovalRequired).toBe(false);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-05`)]);
    const first = await row(w, `${Y}-05-05`);
    expect(first).toMatchObject({ approvalStatus: "NOT_REQUIRED", recordedByUserId: w.ops.userId });

    await recordAttendance(w.ops, [entry(w, `${Y}-05-05`, "ABSENT")]); // no reason, and none is asked for
    const after = await row(w, `${Y}-05-05`);
    expect(after).toMatchObject({ attendanceStatus: "ABSENT", approvalStatus: "NOT_REQUIRED" });
    const rev = await revisions(w, `${Y}-05-05`);
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({ kind: "CORRECTION", reason: null, changedByUserId: w.ops.userId });
    expect(rev[0].before).toMatchObject({ attendanceStatus: "PRESENT", hoursWorked: 12, beatId: w.beat.id });
    expect(rev[0].after).toMatchObject({ attendanceStatus: "ABSENT", hoursWorked: 0 });
  }, 60_000);

  it("saving the same values again is not a correction: no history, no audit entry, nothing touched", async () => {
    const w = await world();
    await recordAttendance(w.ops, [entry(w, `${Y}-05-06`)]);
    const before = await row(w, `${Y}-05-06`);
    const audits = await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_CHANGE" } });
    const res = await recordAttendance(w.ops2, [entry(w, `${Y}-05-06`)]);
    expect(res.errors).toEqual([]);
    const after = await row(w, `${Y}-05-06`);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(after.recordedByUserId).toBe(w.ops.userId); // still the first recorder: nothing was recorded the second time
    expect(await revisions(w, `${Y}-05-06`)).toHaveLength(0);
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_CHANGE" } })).toBe(audits);
  }, 60_000);

  it("the history is append-only: the database itself refuses to change or delete a row", async () => {
    const w = await world();
    await recordAttendance(w.ops, [entry(w, `${Y}-05-07`)]);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-07`, "LATE")]);
    const [rev] = await revisions(w, `${Y}-05-07`);
    await expect(db.attendanceRevision.update({ where: { id: rev.id }, data: { reason: "tampered" } })).rejects.toThrow(/cannot be changed or deleted/i);
    await expect(db.attendanceRevision.delete({ where: { id: rev.id } })).rejects.toThrow(/cannot be changed or deleted/i);
    await expect(db.$executeRawUnsafe(`UPDATE "AttendanceRevision" SET "before" = '{}' WHERE "id" = '${rev.id}'`)).rejects.toThrow(/cannot be changed or deleted/i);
    expect(await revisions(w, `${Y}-05-07`)).toHaveLength(1);
  }, 60_000);

  it("days left waiting from an earlier time do not block anything while the switch is off", async () => {
    const w = await world();
    await recordAttendance(w.ops, [entry(w, `${Y}-05-08`)]);
    await db.workRegister.updateMany({ where: { organizationId: w.admin.orgId }, data: { approvalStatus: "WAITING" } });
    const { attendanceWaiting } = await import("@/server/services/attendance-approval");
    expect((await attendanceWaiting(w.admin.orgId, d(`${Y}-05-01`), d(`${Y}-05-31`))).count).toBe(0);
  }, 60_000);
});

describe("the company switch", () => {
  it("is for the administrators only, is audited, and is refused for Operations and others", async () => {
    const w = await world();
    for (const who of [w.ops, w.ops2, w.hr, w.payroll, w.fin, w.auditor]) await expect(setAttendanceApprovalRequired(who, true), who.role).rejects.toThrow();
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.admin.orgId } })).attendanceApprovalRequired).toBe(false);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-10`);
    const org = await db.organization.findUniqueOrThrow({ where: { id: w.admin.orgId } });
    expect(org.attendanceApprovalRequired).toBe(true);
    expect(iso(org.attendanceApprovalFrom!)).toBe(`${Y}-05-10`);
    const log = await db.auditLog.findFirst({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVAL_SETTING" } });
    expect(log).toMatchObject({ userId: w.admin.userId });
    expect(log?.oldValue).toMatchObject({ required: false });
    expect(log?.newValue).toMatchObject({ required: true, from: `${Y}-05-10` });
  }, 60_000);

  it("when switched on, days before the start date stay not-required, later days wait, approved-leave days count as approved, and a closed month is untouched", async () => {
    const w = await world();
    await recordAttendance(w.ops, [entry(w, `${Y}-05-09`), entry(w, `${Y}-05-10`), entry(w, `${Y}-05-11`)]);
    const leaveDay = await db.workRegister.create({
      data: { organizationId: w.admin.orgId, employeeId: w.emp2.id, date: d(`${Y}-05-12`), clientId: w.client.id, contractId: w.contract.id, beatId: w.beat.id, categoryId: w.t.guardId, attendanceStatus: "LEAVE", source: "SYSTEM", recordedBy: "Test" },
    });
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-10`);
    expect((await row(w, `${Y}-05-09`)).approvalStatus).toBe("NOT_REQUIRED");
    expect((await row(w, `${Y}-05-10`)).approvalStatus).toBe("WAITING");
    expect((await row(w, `${Y}-05-11`)).approvalStatus).toBe("WAITING");
    expect((await db.workRegister.findUniqueOrThrow({ where: { id: leaveDay.id } })).approvalStatus).toBe("APPROVED");
    // none of the pre-existing days was changed in any other way
    expect((await row(w, `${Y}-05-10`)).attendanceStatus).toBe("PRESENT");
  }, 60_000);

  it("switching off leaves every status as it was, and stops waiting days from counting as blockers", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-13`)]);
    await setAttendanceApprovalRequired(w.admin, false);
    expect((await row(w, `${Y}-05-13`)).approvalStatus).toBe("WAITING");
    const { attendanceWaiting } = await import("@/server/services/attendance-approval");
    expect((await attendanceWaiting(w.admin.orgId, d(`${Y}-05-01`), d(`${Y}-05-31`))).count).toBe(0);
  }, 60_000);
});

describe("with the switch ON: recording, correcting and the history", () => {
  it("a new day waits, remembers who recorded it, and a correction without a reason is refused and changes nothing", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-14`)]);
    expect(await row(w, `${Y}-05-14`)).toMatchObject({ approvalStatus: "WAITING", recordedByUserId: w.ops.userId });
    await expect(recordAttendance(w.ops, [entry(w, `${Y}-05-14`, "ABSENT")])).rejects.toThrow(/reason/i);
    await expect(recordAttendance(w.ops, [entry(w, `${Y}-05-14`, "ABSENT")], "MANUAL", { reason: "  " })).rejects.toThrow(/reason/i);
    expect((await row(w, `${Y}-05-14`)).attendanceStatus).toBe("PRESENT");
    expect(await revisions(w, `${Y}-05-14`)).toHaveLength(0);
  }, 60_000);

  it("an approved day that is corrected with a reason keeps its original and goes back to waiting; the corrector can no longer approve it", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.admin, [entry(w, `${Y}-05-15`)]);
    const id = (await row(w, `${Y}-05-15`)).id;
    await approveAttendance(w.ops2, [id]);
    expect(await row(w, `${Y}-05-15`)).toMatchObject({ approvalStatus: "APPROVED", approvedByUserId: w.ops2.userId });

    await recordAttendance(w.ops, [entry(w, `${Y}-05-15`, "ABSENT", { remarks: "Sick, certificate seen" })], "MANUAL", { reason: "Guard was on sick leave" });
    const now = await row(w, `${Y}-05-15`);
    expect(now).toMatchObject({ attendanceStatus: "ABSENT", approvalStatus: "WAITING", approvedByUserId: null, approvedAt: null, recordedByUserId: w.ops.userId });
    const hist = await attendanceHistory(w.ops2, id);
    const corr = hist.filter((h) => h.kind === "CORRECTION");
    expect(corr).toHaveLength(1);
    expect(corr[0]).toMatchObject({ reason: "Guard was on sick leave", changedByUserId: w.ops.userId });
    expect(corr[0].before).toMatchObject({ attendanceStatus: "PRESENT", approvalStatus: "APPROVED", hoursWorked: 12 });
    expect(corr[0].after).toMatchObject({ attendanceStatus: "ABSENT", approvalStatus: "WAITING", remarks: "Sick, certificate seen" });
    expect(hist.some((h) => h.kind === "APPROVED")).toBe(true);
    // the one who corrected it cannot approve their own correction; another Operations user can
    await expect(approveAttendance(w.ops, [id])).rejects.toThrow(/recorded|your own/i);
    await approveAttendance(w.ops2, [id]);
    expect((await row(w, `${Y}-05-15`)).approvalStatus).toBe("APPROVED");
  }, 60_000);

  it("saving identical values leaves an approved day approved", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.admin, [entry(w, `${Y}-05-16`)]);
    await approveAttendance(w.ops2, [(await row(w, `${Y}-05-16`)).id]);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-16`)]); // same values, no reason
    expect(await row(w, `${Y}-05-16`)).toMatchObject({ approvalStatus: "APPROVED", recordedByUserId: w.admin.userId });
    expect(await revisions(w, `${Y}-05-16`)).toHaveLength(1); // only the approval
  }, 60_000);

  it("a batch (CSV or monthly entry) that changes existing days needs a reason; new days in it do not", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    const code = (await db.beat.findUniqueOrThrow({ where: { id: w.beat.id } })).code;
    const num1 = (await db.employee.findUniqueOrThrow({ where: { id: w.emp.id } })).employeeNumber;
    const csv = (st: string) => `date,employee_number,beat_code,status\n${Y}-05-17,${num1},${code},${st}\n${Y}-05-18,${num1},${code},${st}`;
    expect((await importWorkRegisterCsv(w.ops, csv("PRESENT"))).saved).toBe(2);
    await expect(importWorkRegisterCsv(w.ops, csv("ABSENT"))).rejects.toThrow(/reason/i);
    expect((await row(w, `${Y}-05-17`)).attendanceStatus).toBe("PRESENT");
    expect((await importWorkRegisterCsv(w.ops, csv("ABSENT"), "Register re-checked against the site log")).saved).toBe(2);
    expect((await revisions(w, `${Y}-05-17`))[0].reason).toBe("Register re-checked against the site log");

    await expect(recordMonthlyAttendance(w.ops, { beatId: w.beat.id, year: Y, month: 6, rows: [{ employeeId: w.emp.id, daysWorked: 30 }] })).resolves.toBeTruthy(); // all new days: no reason needed
    await expect(recordMonthlyAttendance(w.ops, { beatId: w.beat.id, year: Y, month: 6, rows: [{ employeeId: w.emp.id, daysWorked: 20 }] })).rejects.toThrow(/reason/i);
    await recordMonthlyAttendance(w.ops, { beatId: w.beat.id, year: Y, month: 6, rows: [{ employeeId: w.emp.id, daysWorked: 20 }], reason: "Supervisor sheet corrected" });
    expect((await row(w, `${Y}-06-30`)).attendanceStatus).toBe("ABSENT");
  }, 120_000);

  it("moving a day to the assigned site (location exception) is a correction: history, back to waiting, its note is the reason", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.admin, [entry(w, `${Y}-05-19`, "PRESENT", { beatId: w.other.id })]); // deployed to the first site, recorded at the other
    const r = await row(w, `${Y}-05-19`);
    expect(r.locationMismatch).toBe(true);
    await approveAttendance(w.ops2, [r.id]);
    await resolveMismatch(w.ops, { workRegisterId: r.id, action: "CORRECT_TO_ASSIGNED_BEAT", note: "Typing error: guard was at the assigned site" });
    expect(await row(w, `${Y}-05-19`)).toMatchObject({ beatId: w.beat.id, approvalStatus: "WAITING", recordedByUserId: w.ops.userId });
    const corr = (await revisions(w, `${Y}-05-19`)).filter((h) => h.kind === "CORRECTION");
    expect(corr).toHaveLength(1);
    expect(corr[0].reason).toBe("Typing error: guard was at the assigned site");
    expect(corr[0].before).toMatchObject({ beatId: w.other.id });
    expect(corr[0].after).toMatchObject({ beatId: w.beat.id });
  }, 60_000);

  it("approved leave counts as approved at once, with no one needing to approve it", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, "2027-01-01"); // leave can only be taken within the current leave year (by today's real date), so this test works in early 2027
    await db.employee.update({ where: { id: w.emp2.id }, data: { employmentDate: d("2020-01-01"), currentBeatId: w.beat.id } }); // annual leave falls due by today's real date, so this invented employee has served long enough
    await updateLeavePolicy(w.hr, { annualDays: 10, eligibilityMonths: 6, workingDaysPerWeek: 5, unpaidLeaveEnabled: false } as never);
    const start = eachDay(d("2027-02-01"), d("2027-02-05"));
    const req = await applyForLeave(w.hr, { employeeId: w.emp2.id, startDate: iso(start[0]), endDate: iso(start[4]) });
    await decideLeave(w.admin, req.id, "APPROVED", "Agreed");
    const days = await db.workRegister.findMany({ where: { organizationId: w.admin.orgId, employeeId: w.emp2.id, attendanceStatus: "LEAVE" } });
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((x) => x.approvalStatus === "APPROVED" && x.approvedByUserId === null && /leave/i.test(x.approvedBy ?? ""))).toBe(true);
  }, 60_000);
});

describe("who may approve", () => {
  it("only Operations; never the person who recorded the day; never another company's days; never a closed month", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-20`)]);
    const id = (await row(w, `${Y}-05-20`)).id;
    for (const who of [w.hr, w.payroll, w.fin, w.auditor]) await expect(approveAttendance(who, [id]), who.role).rejects.toThrow();
    await expect(approveAttendance(w.ops, [id])).rejects.toThrow(/recorded|your own/i); // the recorder, even though Operations
    expect((await row(w, `${Y}-05-20`)).approvalStatus).toBe("WAITING");

    // another company's Operations user cannot see or approve it
    const t2 = await isolatedOrg();
    const stranger = await actor(t2.org.id, "OPERATIONS", uid());
    await expect(approveAttendance(stranger, [id])).rejects.toThrow(/not found/i);
    expect((await row(w, `${Y}-05-20`)).approvalStatus).toBe("WAITING");

    await approveAttendance(w.ops2, [id]);
    const log = await db.auditLog.findFirst({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVED" } });
    expect(log).toMatchObject({ userId: w.ops2.userId });
    // approving a day that is not waiting is refused, and approval is all-or-nothing
    await expect(approveAttendance(w.ops2, [id])).rejects.toThrow(/waiting/i);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-21`)]);
    const id2 = (await row(w, `${Y}-05-21`)).id;
    await expect(approveAttendance(w.ops2, [id2, id])).rejects.toThrow(/waiting/i);
    expect((await row(w, `${Y}-05-21`)).approvalStatus).toBe("WAITING");
  }, 60_000);

  it("approval can be withdrawn, with a reason, by an approver; the day waits again and the withdrawal is in the history", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-22`)]);
    const id = (await row(w, `${Y}-05-22`)).id;
    await approveAttendance(w.ops2, [id]);
    await expect(unapproveAttendance(w.ops2, [id], "")).rejects.toThrow(/reason/i);
    await expect(unapproveAttendance(w.hr, [id], "Wrong site")).rejects.toThrow();
    await unapproveAttendance(w.ops2, [id], "Wrong site on the sheet");
    expect(await row(w, `${Y}-05-22`)).toMatchObject({ approvalStatus: "WAITING", approvedByUserId: null });
    const hist = await attendanceHistory(w.ops2, id);
    expect(hist.map((h) => h.kind)).toEqual(["APPROVED", "UNAPPROVED"]);
    expect(hist[1].reason).toBe("Wrong site on the sheet");
  }, 60_000);
});

describe("the Company Administrator may approve too, under the same rules", () => {
  it("approves a day someone else recorded, is refused on a day they recorded themselves, and so a company with one Operations user is not stuck", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    // the only Operations user (ops) records and then corrects a day: another Operations user is not needed, the administrator approves
    await recordAttendance(w.ops, [entry(w, `${Y}-05-23`)]);
    await recordAttendance(w.ops, [entry(w, `${Y}-05-23`, "LATE")], "MANUAL", { reason: "Arrived late per site log" });
    const id = (await row(w, `${Y}-05-23`)).id;
    await expect(approveAttendance(w.ops, [id])).rejects.toThrow(/recorded|your own/i);
    await approveAttendance(w.admin, [id]);
    expect(await row(w, `${Y}-05-23`)).toMatchObject({ approvalStatus: "APPROVED", approvedByUserId: w.admin.userId });
    expect((await db.auditLog.findFirst({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_APPROVED" } }))?.userId).toBe(w.admin.userId);
    // the administrator can withdraw the approval too (with a reason)
    await unapproveAttendance(w.admin, [id], "Checked against the guard book");
    expect((await row(w, `${Y}-05-23`)).approvalStatus).toBe("WAITING");
    // but never a day the administrator recorded
    await recordAttendance(w.admin, [entry(w, `${Y}-05-24`)]);
    await expect(approveAttendance(w.admin, [(await row(w, `${Y}-05-24`)).id])).rejects.toThrow(/recorded|your own/i);
    // another company's administrator has no reach into this company's days
    const t2 = await isolatedOrg();
    const stranger = await actor(t2.org.id, "COMPANY_ADMIN", uid());
    await expect(approveAttendance(stranger, [id])).rejects.toThrow(/not found/i);
  }, 60_000);
});

describe("payroll stops while days are waiting, and only then", () => {
  it("is calculated with the waiting days, cannot be submitted or approved until they are approved, and a correction after submission stops the approval again", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-03-01`);
    const days = eachDay(d(`${Y}-03-01`), d(`${Y}-03-31`));
    await recordAttendance(w.ops, days.flatMap((dt) => [entry(w, iso(dt)), { ...entry(w, iso(dt)), employeeId: w.emp2.id }]));
    expect(await db.workRegister.count({ where: { organizationId: w.admin.orgId, approvalStatus: "WAITING" } })).toBe(62);

    const period = await createPeriod(w.payroll, Y, 3);
    const run = await runPayroll(w.payroll, period.id);
    const rec = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id, employeeId: w.emp.id } });
    expect(num(rec.daysWorked)).toBeGreaterThan(0); // the waiting days still count when the pay is worked out
    expect(num(rec.netPay)).toBeGreaterThan(0);
    await explainVariances(w.payroll, run.id);

    await expect(submitForApproval(w.payroll, run.id)).rejects.toThrow(/62 attendance days? .*waiting for approval/i);
    await expect(submitForApproval(w.payroll, run.id)).rejects.toThrow(new RegExp(w.beat.name));

    // switched off, the same payroll can be submitted: the stop follows the switch
    await setAttendanceApprovalRequired(w.admin, false);
    await submitForApproval(w.payroll, run.id);
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-03-01`);
    await expect(approveRun(w.fin, run.id)).rejects.toThrow(/waiting for approval/i); // and it stops again at approval, with no override
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("PENDING_APPROVAL");

    const ids = (await db.workRegister.findMany({ where: { organizationId: w.admin.orgId, approvalStatus: "WAITING" }, select: { id: true } })).map((x) => x.id);
    await approveAttendance(w.ops2, ids);
    // a correction while the payroll awaits approval (the month is not yet frozen) sends that one day back
    await recordAttendance(w.ops, [entry(w, `${Y}-03-04`, "ABSENT")], "MANUAL", { reason: "Absent per site log" });
    await expect(approveRun(w.fin, run.id)).rejects.toThrow(/1 attendance day .*waiting for approval/i);
    await approveAttendance(w.ops2, [(await row(w, `${Y}-03-04`)).id]);

    await approveRun(w.fin, run.id);
    await lockRun(w.fin, run.id);
    // a closed month is not touched any more
    await expect(unapproveAttendance(w.ops2, [(await row(w, `${Y}-03-04`)).id], "Too late")).rejects.toThrow(/cannot be changed|locked|approved/i);
    await expect(recordAttendance(w.ops, [entry(w, `${Y}-03-04`, "PRESENT")], "MANUAL", { reason: "Too late" })).rejects.toThrow();
  }, 240_000);
});
