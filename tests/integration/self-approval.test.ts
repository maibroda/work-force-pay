import { describe, expect, it, beforeAll } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { eachDay, iso, monthEnd, monthStart } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { createMovement, approveMovement, deployEmployee, resolveMismatch } from "@/server/services/operations";
import { approveArrears, approveDeduction, approveOtherEarning, approveOvertime, createArrears, createDeduction, createOtherEarning, createOvertime } from "@/server/services/inputs";
import { approveExit, initiateExit } from "@/server/services/hr";
import { applyForLeave, decideLeave } from "@/server/services/leave";
import { createPeriod } from "@/server/services/payroll";
import { copyStatutoryRules } from "@/server/services/statutory";
import { todayUtc } from "@/server/services/hr-policy";
import { compileEmployeeData } from "@/server/services/data-requests";
import { anonymizeEmployee } from "@/server/services/employee-retention";
import { isolatedOrg, uid } from "../helpers";

/**
 * NOBODY APPROVES WHAT THEY ENTERED (docs/plans/self-approval-guard.md). Every item is entered through the same function the screen calls, then the same person tries to approve it while
 * another person in the company could. Each must be refused, leave the item waiting, and still let the other person approve it.
 */

const plusDays = (n: number) => new Date(todayUtc().getTime() + n * 86_400_000);
const YEAR = 2079;
const MONTH = 3;
const FROM = iso(monthStart(YEAR, MONTH));

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `selfapprove.${role}.${tag}@selfapprove.test`.toLowerCase(), name: `Approver ${tag}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function world() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  // two company administrators: each holds both the right to enter and the right to approve, so only the person rule stands between them
  const admin = await actor(t.org.id, "COMPANY_ADMIN", `${tag}A`);
  const other = await actor(t.org.id, "COMPANY_ADMIN", `${tag}B`);

  const client = await createClient(admin, { name: `SA Client ${tag}` });
  const components = DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable }));
  const structure = await createStructure(admin, { code: `SA-${tag}`, name: `SA Structure ${tag}`, effectiveFrom: FROM, activate: true, components });
  const contract = await createContract(admin, { clientId: client.id, name: `SA Contract ${tag}`, startDate: FROM, defaultStructureId: structure.id, operativeSharePct: 70, businessLine: "GUARDING" });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 120000, effectiveFrom: FROM });
  const beat = await createBeat(admin, { contractId: contract.id, name: `SA Site ${tag}`, approvedStrength: 8 });
  const beat2 = await createBeat(admin, { contractId: contract.id, name: `SA Second Site ${tag}`, approvedStrength: 8 });

  const hire = async (label: string) => {
    const e = await createEmployee(admin, { firstName: "Self", lastName: `${label}${tag}`, employmentDate: iso(plusDays(-400)), categoryId: t.guardId });
    await deployEmployee(admin, { employeeId: e.id, beatId: beat.id, startDate: FROM });
    return e;
  };
  const employee = await hire("Worker");
  const period = await createPeriod(admin, YEAR, MONTH);
  const days = eachDay(monthStart(YEAR, MONTH), monthEnd(YEAR, MONTH)).map((d) => iso(d));
  return { t, orgId: t.org.id, admin, other, beat, beat2, employee, hire, period, days };
}

type World = Awaited<ReturnType<typeof world>>;
let w: World;
beforeAll(async () => {
  w = await world();
}, 120_000);

interface Case {
  name: string;
  /** `n` keeps two items of one kind apart. */
  enter: (maker: Ctx, n: number) => Promise<{ id: string }>;
  approve: (who: Ctx, id: string) => Promise<unknown>;
  status: (id: string) => Promise<string>;
  /** What is stored about who entered and who approved. */
  stored: (id: string) => Promise<{ by: string | null; approver: string | null; alone: boolean }>;
  /** Writes the maker in as the approver, going round the application. */
  forge: (id: string, userId: string) => Promise<unknown>;
}

const CASES: Case[] = [
  {
    name: "overtime",
    enter: (m, n) => createOvertime(m, { employeeId: w.employee.id, beatId: w.beat.id, periodId: w.period.id, date: w.days[n], hours: 2, source: "MANUAL", approvalReference: `APR-${n}` }),
    approve: (who, id) => approveOvertime(who, id),
    status: async (id) => (await db.overtime.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.overtime.findUniqueOrThrow({ where: { id } });
      return { by: r.createdByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.overtime.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "a deduction",
    enter: (m, n) => createDeduction(m, { employeeId: w.employee.id, periodId: w.period.id, deductionType: "OTHER", amount: 1000 + n, reason: "Synthetic test deduction", authorityReference: `AUTH-${n}` }),
    approve: (who, id) => approveDeduction(who, id),
    status: async (id) => (await db.deduction.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.deduction.findUniqueOrThrow({ where: { id } });
      return { by: r.requestedByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.deduction.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "other earnings",
    enter: (m, n) => createOtherEarning(m, { employeeId: w.employee.id, periodId: w.period.id, name: `Allowance ${n}`, amount: 1000 + n, taxable: true, reason: "Synthetic test earning" }),
    approve: (who, id) => approveOtherEarning(who, id),
    status: async (id) => (await db.otherEarning.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.otherEarning.findUniqueOrThrow({ where: { id } });
      return { by: r.createdByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.otherEarning.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "arrears",
    enter: (m, n) => createArrears(m, { employeeId: w.employee.id, originalPeriodId: w.period.id, arrearsType: "MISSED_PAYMENT", originalAmount: 0, correctedAmount: 1000 + n, reason: "Synthetic test arrears" }),
    approve: (who, id) => approveArrears(who, id),
    status: async (id) => (await db.arrears.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.arrears.findUniqueOrThrow({ where: { id } });
      return { by: r.requestedByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.arrears.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "a staff movement",
    enter: async (m, n) => {
      const e = await w.hire(`Mover${n}`);
      return createMovement(m, { employeeId: e.id, toBeatId: w.beat2.id, movementType: "LOCATION_TRANSFER", movementDate: w.days[0], effectiveDate: w.days[9], reason: "Synthetic test movement" });
    },
    approve: (who, id) => approveMovement(who, id),
    status: async (id) => (await db.staffMovement.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.staffMovement.findUniqueOrThrow({ where: { id } });
      return { by: r.requestedByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.staffMovement.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "a staff exit",
    enter: async (m, n) => {
      const e = await w.hire(`Leaver${n}`);
      return initiateExit(m, { employeeId: e.id, exitType: "RESIGNATION", noticeDate: iso(todayUtc()), lastWorkingDate: iso(plusDays(30)), reason: "Synthetic test exit" });
    },
    approve: (who, id) => approveExit(who, id),
    status: async (id) => (await db.exitRecord.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.exitRecord.findUniqueOrThrow({ where: { id } });
      return { by: r.initiatedByUserId, approver: r.approvedByUserId, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.exitRecord.update({ where: { id }, data: { approvedByUserId: userId } }),
  },
  {
    name: "leave entered for somebody else",
    enter: async (m, n) => {
      const e = await w.hire(`Resting${n}`);
      return applyForLeave(m, { employeeId: e.id, startDate: iso(plusDays(7)), endDate: iso(plusDays(11)), reason: "Synthetic test leave" });
    },
    approve: (who, id) => decideLeave(who, id, "APPROVED"),
    status: async (id) => (await db.leaveRequest.findUniqueOrThrow({ where: { id } })).status,
    stored: async (id) => {
      const r = await db.leaveRequest.findUniqueOrThrow({ where: { id } });
      return { by: r.requestedByUserId, approver: r.decidedById, alone: r.approvedSingleHolder };
    },
    forge: (id, userId) => db.leaveRequest.update({ where: { id }, data: { decidedById: userId } }),
  },
];

describe.each(CASES)("$name", (c) => {
  it("is not approved by the person who entered it while another person could, and stays waiting", async () => {
    const item = await c.enter(w.admin, 1);
    await expect(c.approve(w.admin, item.id)).rejects.toThrow(/different person/i);
    expect(await c.status(item.id)).toBe("PENDING");
  }, 60_000);

  it("is approved by a different person", async () => {
    const item = await c.enter(w.admin, 2);
    await c.approve(w.other, item.id);
    expect(await c.status(item.id)).toBe("APPROVED");
    expect(await c.stored(item.id)).toEqual({ by: w.admin.userId, approver: w.other.userId, alone: false });
    // the database refuses the maker as approver even for a write that goes round the application
    await expect(c.forge(item.id, w.admin.userId)).rejects.toThrow(/own_entry_check/);
  }, 60_000);
});

describe("items entered before the change, which hold the maker's name and no user account", () => {
  it("still refuses the person of the same name", async () => {
    const item = await db.deduction.create({
      data: { organizationId: w.orgId, employeeId: w.employee.id, periodId: w.period.id, deductionType: "OTHER", amount: 500, reason: "Entered before the change", authorityReference: "AUTH-OLD", requestedBy: w.admin.name, status: "PENDING" },
    });
    await expect(approveDeduction(w.admin, item.id)).rejects.toThrow(/different person/i);
  });
});

/** A company where one person alone holds the rights: a second account that is switched off, and every other company's people, count for nothing. */
async function loneCompany() {
  const t = await isolatedOrg();
  const tag = uid();
  const solo = await actor(t.org.id, "COMPANY_ADMIN", `${tag}S`);
  const off = await actor(t.org.id, "COMPANY_ADMIN", `${tag}O`);
  await db.user.update({ where: { id: off.userId }, data: { active: false } });
  const employee = await createEmployee(solo, { firstName: "Lone", lastName: `Worker${tag}`, employmentDate: iso(plusDays(-400)), categoryId: t.guardId });
  const period = await createPeriod(solo, YEAR, MONTH);
  const deduction = () => createDeduction(solo, { employeeId: employee.id, periodId: period.id, deductionType: "OTHER", amount: 2500, reason: "Synthetic test deduction", authorityReference: `AUTH-${uid()}` });
  return { t, tag, solo, off, employee, deduction };
}

describe("the only person who could approve", () => {
  const WHY = "Sole administrator this month; checked against the signed authority.";

  it("approves their own entry only with a written reason, and the record is flagged", async () => {
    const c = await loneCompany();
    const item = await c.deduction();
    await expect(approveDeduction(c.solo, item.id)).rejects.toThrow(/only person/i);
    await expect(approveDeduction(c.solo, item.id, { reason: "because" })).rejects.toThrow(/only person/i);
    await approveDeduction(c.solo, item.id, { reason: WHY });
    const row = await db.deduction.findUniqueOrThrow({ where: { id: item.id } });
    expect(row).toMatchObject({ status: "APPROVED", approvedByUserId: c.solo.userId, requestedByUserId: c.solo.userId, approvedSingleHolder: true, approvedSingleReason: WHY });
    // the audit trail carries the flag and never the reason
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: c.t.org.id, action: "DEDUCTION_APPROVE", entityId: item.id } });
    expect(JSON.stringify(audit.newValue)).toContain('"approvedSingleHolder":true');
    expect(JSON.stringify(audit)).not.toContain("signed authority");
  }, 60_000);

  it("leaves the written reason in the employee's data copy, and erasure removes it but not the flag", async () => {
    const c = await loneCompany();
    const leaver = await initiateExit(c.solo, { employeeId: c.employee.id, exitType: "RESIGNATION", noticeDate: iso(todayUtc()), lastWorkingDate: iso(plusDays(30)), reason: "Synthetic test exit" });
    await approveExit(c.solo, leaver.id, undefined, { reason: WHY });
    expect(JSON.stringify(await compileEmployeeData(c.t.org.id, c.employee.id))).toContain(WHY);
    await db.$transaction((tx) => anonymizeEmployee(tx, c.t.org.id, c.employee.id, new Date()));
    const row = await db.exitRecord.findUniqueOrThrow({ where: { id: leaver.id } });
    expect(row).toMatchObject({ approvedSingleReason: null, approvedSingleHolder: true });
  }, 60_000);

  it("is no longer the only one once another account is switched on, reason or no reason", async () => {
    const c = await loneCompany();
    const item = await c.deduction();
    await db.user.update({ where: { id: c.off.userId }, data: { active: true } });
    await expect(approveDeduction(c.solo, item.id, { reason: WHY })).rejects.toThrow(/different person/i);
    await approveDeduction(c.off, item.id);
  }, 60_000);

  it("is not the only one for leave while the guard has a supervisor who could approve it", async () => {
    const c = await loneCompany();
    const supervisor = await actor(c.t.org.id, "SUPERVISOR", `${c.tag}V`);
    const client = await db.client.create({ data: { organizationId: c.t.org.id, code: `C${c.tag}`, name: "Lone Client" } });
    const contract = await db.contract.create({ data: { organizationId: c.t.org.id, clientId: client.id, contractNumber: `CT${c.tag}`, name: "Lone Contract", startDate: monthStart(YEAR, MONTH) } });
    const beat = await db.beat.create({ data: { organizationId: c.t.org.id, clientId: client.id, contractId: contract.id, code: `B${c.tag}`, name: "Lone Site", supervisorId: supervisor.userId } });
    await db.employee.update({ where: { id: c.employee.id }, data: { currentBeatId: beat.id } });
    const request = await applyForLeave(c.solo, { employeeId: c.employee.id, startDate: iso(plusDays(7)), endDate: iso(plusDays(11)), reason: "Synthetic test leave" });
    await expect(decideLeave(c.solo, request.id, "APPROVED", undefined, { reason: WHY })).rejects.toThrow(/different person/i);
    await decideLeave(supervisor, request.id, "APPROVED");
    expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: request.id } })).approvedSingleHolder).toBe(false);
  }, 60_000);

  it("may always reject what they entered", async () => {
    const item = await w.hire("Refused");
    const request = await applyForLeave(w.admin, { employeeId: item.id, startDate: iso(plusDays(14)), endDate: iso(plusDays(18)), reason: "Synthetic test leave" });
    await decideLeave(w.admin, request.id, "REJECTED", "Entered for the wrong week");
    expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("REJECTED");
  }, 60_000);
});

describe("accepting a wrong-site attendance as relief", () => {
  it("raises the movement and leaves the exception open until somebody else approves it", async () => {
    const guard = await w.hire("Strayed");
    const day = await db.workRegister.create({
      data: { organizationId: w.orgId, employeeId: guard.id, date: new Date(`${w.days[5]}T00:00:00Z`), clientId: w.beat2.clientId, contractId: w.beat2.contractId, beatId: w.beat2.id, categoryId: w.t.guardId, attendanceStatus: "PRESENT", locationMismatch: true, recordedBy: w.admin.name, recordedByUserId: w.admin.userId },
    });
    const accept = () => resolveMismatch(w.admin, { workRegisterId: day.id, action: "ACCEPT_AS_RELIEF", note: "Covered an absent colleague" });
    await accept();
    const relief = await db.staffMovement.findFirstOrThrow({ where: { organizationId: w.orgId, employeeId: guard.id, movementType: "RELIEF" } });
    expect(relief.status).toBe("PENDING");
    expect((await db.workRegister.findUniqueOrThrow({ where: { id: day.id } })).locationMismatch).toBe(true);
    await expect(accept()).rejects.toThrow(/already waiting/i);
    await expect(approveMovement(w.admin, relief.id)).rejects.toThrow(/different person/i);
    await approveMovement(w.other, relief.id);
    expect((await db.workRegister.findUniqueOrThrow({ where: { id: day.id } })).locationMismatch).toBe(false);
  }, 60_000);
});
