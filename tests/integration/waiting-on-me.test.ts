import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import type { Entitlements } from "@/lib/entitlements/guard";
import type { ModuleKey } from "@/lib/entitlements/catalogue";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { setAttendanceApprovalRequired } from "@/server/services/attendance-approval";
import { proposePayRate } from "@/server/services/pay-rate-proposals";
import { requestChange } from "@/server/services/change-requests";
import { requestTraining } from "@/server/services/training-evaluation";
import { openRequest } from "@/server/services/data-requests";
import { waitingOnMe } from "@/server/services/waiting-on-me";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { copyStatutoryRules } from "@/server/services/statutory";
import { isolatedOrg, uid } from "../helpers";

/**
 * WHAT NEEDS YOU (docs/plans/navigation-and-home.md). The dashboard lists the queues that are waiting on the signed-in person. Each count applies the same separation rule the queue applies when
 * it is decided: your own proposals, requests and recordings never count for you, and neither does anything about your own pay or details. Read-only. Invented data only, in the test's own company.
 */
const Y = 2086;
async function actor(orgId: string, role: Ctx["role"], tag: string, n = 1, employeeId: string | null = null): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `wait.${role.toLowerCase()}${n}.${tag}@wait.test`.toLowerCase(), name: `Wait ${role} ${n}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId };
}
const count = async (ctx: Ctx, key: string) => (await waitingOnMe(ctx)).find((i) => i.key === key)?.count ?? 0;
const keys = async (ctx: Ctx) => (await waitingOnMe(ctx)).map((i) => i.key).sort();

async function world() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await actor(t.org.id, "COMPANY_ADMIN", tag, 1);
  const admin2 = await actor(t.org.id, "COMPANY_ADMIN", tag, 2);
  const hr = await actor(t.org.id, "HR_ADMIN", tag, 1);
  const hr2 = await actor(t.org.id, "HR_ADMIN", tag, 2);
  const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag, 1);
  const payroll2 = await actor(t.org.id, "PAYROLL_ADMIN", tag, 2);
  const ops = await actor(t.org.id, "OPERATIONS", tag, 1);
  const ops2 = await actor(t.org.id, "OPERATIONS", tag, 2);
  const fin = await actor(t.org.id, "FINANCE", tag);
  const supervisor = await actor(t.org.id, "SUPERVISOR", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Wait PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `WT-${tag}`,
    name: `Wait structure ${tag}`,
    effectiveFrom: `${Y}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Wait Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Wait Contract ${tag}`, startDate: `${Y}-01-01`, defaultStructureId: structure.id, operativeSharePct: 45 });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${Y}-01-01` });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Wait Site ${tag}`, approvedStrength: 5 });
  const mk = async (n: string) => {
    const e = await createEmployee(hr, {
      firstName: "Wait", lastName: `${n}${tag}`, employmentDate: `${Y - 1}-06-01`, categoryId: t.guardId, stateOfResidence: "Lagos", nhfContributes: true,
      taxId: `TIN${tag}${n}1234`, pfa: pfa.name, pensionPin: `PEN${tag}${n}98`, bankName: "GTBank", accountNumber: `72${String(Date.now()).slice(-7)}${n.length}`, accountName: `WAIT ${n} ${tag}`,
    });
    await deployEmployee(ops, { employeeId: e.id, beatId: beat.id, startDate: `${Y - 1}-07-01`, shift: "DAY" });
    return e;
  };
  const emp = await mk("A");
  const emp2 = await mk("B");
  return { t, tag, admin, admin2, hr, hr2, payroll, payroll2, ops, ops2, fin, supervisor, beat, emp, emp2 };
}
type W = Awaited<ReturnType<typeof world>>;
const day = (w: W, date: string) => ({ employeeId: w.emp.id, beatId: w.beat.id, date, status: "PRESENT" as const, shift: "DAY" as const });

describe("attendance days waiting for approval", () => {
  it("counts the days someone else recorded, never the ones you recorded yourself", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [day(w, `${Y}-05-04`), day(w, `${Y}-05-05`), day(w, `${Y}-05-06`)]);
    await recordAttendance(w.ops2, [{ ...day(w, `${Y}-05-07`), employeeId: w.emp2.id }]);
    expect(await count(w.ops, "ATTENDANCE")).toBe(1); // only the day ops2 recorded
    expect(await count(w.ops2, "ATTENDANCE")).toBe(3);
    expect(await count(w.admin, "ATTENDANCE")).toBe(4);
  });
  it("an older day that has no recorder id is still treated as yours when your name is on it", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [day(w, `${Y}-05-04`), day(w, `${Y}-05-05`)]);
    await db.workRegister.updateMany({ where: { organizationId: w.t.org.id, recordedByUserId: w.ops.userId }, data: { recordedByUserId: null } });
    expect((await db.workRegister.count({ where: { organizationId: w.t.org.id, recordedByUserId: null, recordedBy: w.ops.name } }))).toBe(2);
    expect(await count(w.ops, "ATTENDANCE")).toBe(0);
    expect(await count(w.ops2, "ATTENDANCE")).toBe(2);
  });
  it("is not shown once the company switches approval off again, even though days were left waiting", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [day(w, `${Y}-05-04`)]);
    expect(await count(w.admin, "ATTENDANCE")).toBe(1);
    await setAttendanceApprovalRequired(w.admin, false);
    expect(await count(w.admin, "ATTENDANCE")).toBe(0);
  });
  it("is not shown at all while the company has not switched approval on", async () => {
    const w = await world();
    await recordAttendance(w.ops, [day(w, `${Y}-05-04`)]);
    expect(await count(w.admin, "ATTENDANCE")).toBe(0);
    expect(await keys(w.admin)).not.toContain("ATTENDANCE");
  });
});

describe("pay rate proposals", () => {
  it("never counts your own proposal, nor a proposal about your own pay", async () => {
    const w = await world();
    const me = await actor(w.t.org.id, "COMPANY_ADMIN", w.tag, 3, w.emp2.id); // this administrator is also an employee
    await proposePayRate(w.payroll, { employeeId: w.emp.id, monthlyGross: 250000, reason: "Office staff on a personal gross", effectiveFrom: `${Y}-06-01` });
    await proposePayRate(w.payroll2, { employeeId: w.emp2.id, monthlyGross: 260000, reason: "Office staff on a personal gross", effectiveFrom: `${Y}-06-01` });
    expect(await count(w.payroll, "PAY_RATES")).toBe(1); // not their own
    expect(await count(w.payroll2, "PAY_RATES")).toBe(1);
    expect(await count(w.admin, "PAY_RATES")).toBe(2);
    expect(await count(me, "PAY_RATES")).toBe(1); // the proposal about employee B is their own pay
  });
});

describe("bank, tax and pension change requests", () => {
  it("counts for those who may decide, not for the person who asked, and not for someone who can only read them", async () => {
    const w = await world();
    await requestChange(w.hr, w.emp.id, "BANK", { bankName: "GTBank", accountNumber: "0123456789", accountName: "WAIT A NEW" }, "New account opened");
    expect(await count(w.hr, "DETAIL_CHANGES")).toBe(0); // they asked
    expect(await count(w.hr2, "DETAIL_CHANGES")).toBe(1);
    expect(await count(w.admin, "DETAIL_CHANGES")).toBe(1);
    expect(await count(w.fin, "DETAIL_CHANGES")).toBe(1);
    expect(await keys(w.payroll)).not.toContain("DETAIL_CHANGES"); // cannot decide
    const me = await actor(w.t.org.id, "HR_ADMIN", w.tag, 3, w.emp.id);
    expect(await count(me, "DETAIL_CHANGES")).toBe(0); // their own details
  });
});

describe("training requests and data access requests", () => {
  it("a training request is for HR other than the one who asked", async () => {
    const w = await world();
    await requestTraining(w.hr, { employeeId: w.emp.id, courseName: "Fire safety refresher", reason: "Certificate has expired and must be renewed." });
    expect(await count(w.hr, "TRAINING")).toBe(0);
    expect(await count(w.hr2, "TRAINING")).toBe(1);
    expect(await count(w.admin, "TRAINING")).toBe(1);
  });
  it("an open data access request counts for HR, and the overdue ones are counted too", async () => {
    const w = await world();
    await openRequest(w.hr, { employeeId: w.emp.id, requesterName: "The employee", receivedOn: "2024-01-05" });
    await openRequest(w.hr, { employeeId: w.emp2.id, requesterName: "The employee", receivedOn: new Date().toISOString().slice(0, 10) });
    const item = (await waitingOnMe(w.hr)).find((i) => i.key === "DATA_REQUESTS")!;
    expect(item.count).toBe(2);
    expect(item.overdue).toBe(1);
    expect(item.text).toBe("2 data access requests open, 1 overdue");
  });
});

describe("who sees what", () => {
  it("a person sees only the queues they may open and decide in", async () => {
    const w = await world();
    await setAttendanceApprovalRequired(w.admin, true, `${Y}-05-01`);
    await recordAttendance(w.ops, [day(w, `${Y}-05-04`)]);
    await proposePayRate(w.payroll, { employeeId: w.emp.id, monthlyGross: 250000, reason: "Office staff on a personal gross", effectiveFrom: `${Y}-06-01` });
    await requestChange(w.hr, w.emp.id, "TAX", { taxId: `TIN${w.tag}ZZ99` }, "Tax office reissued the number");
    await requestTraining(w.hr, { employeeId: w.emp2.id, courseName: "First aid", reason: "Needed for the new site and not yet held." });
    await openRequest(w.hr, { employeeId: w.emp.id, requesterName: "The employee", receivedOn: "2024-01-05" });
    expect(await keys(w.admin)).toEqual(["ATTENDANCE", "DATA_REQUESTS", "DETAIL_CHANGES", "PAY_RATES", "TRAINING"]);
    expect(await keys(w.ops2)).toEqual(["ATTENDANCE"]);
    expect(await keys(w.payroll2)).toEqual(["PAY_RATES"]);
    expect(await keys(w.hr2)).toEqual(["DATA_REQUESTS", "DETAIL_CHANGES", "TRAINING"]);
    expect(await keys(w.supervisor)).toEqual([]);
  });
  it("a company that does not have the HR module is not shown HR queues", async () => {
    const w = await world();
    await requestTraining(w.hr, { employeeId: w.emp.id, courseName: "Fire safety refresher", reason: "Certificate has expired and must be renewed." });
    const modules = ["core", "payroll", "operations"] as ModuleKey[];
    const without: Ctx = { ...w.admin, entitlements: { modules, modes: { hr: "ENFORCE" } } as Entitlements };
    expect(await keys(without)).not.toContain("TRAINING");
    expect(await count(w.admin, "TRAINING")).toBe(1);
  });
  it("never counts another company's items", async () => {
    const a = await world();
    const b = await world();
    await requestTraining(a.hr, { employeeId: a.emp.id, courseName: "Fire safety refresher", reason: "Certificate has expired and must be renewed." });
    await proposePayRate(a.payroll, { employeeId: a.emp.id, monthlyGross: 250000, reason: "Office staff on a personal gross", effectiveFrom: `${Y}-06-01` });
    expect(await count(b.admin, "TRAINING")).toBe(0);
    expect(await count(b.admin, "PAY_RATES")).toBe(0);
    expect(await keys(b.admin)).toEqual([]);
  });
  it("writes nothing: counting leaves the audit log and the queues as they were", async () => {
    const w = await world();
    await requestChange(w.hr, w.emp.id, "TAX", { taxId: `TIN${w.tag}ZZ98` }, "Tax office reissued the number");
    const before = [await db.auditLog.count({ where: { organizationId: w.t.org.id } }), await db.employeeChangeRequest.count({ where: { organizationId: w.t.org.id, status: "PENDING" } })];
    await waitingOnMe(w.admin);
    await waitingOnMe(w.hr2);
    expect([await db.auditLog.count({ where: { organizationId: w.t.org.id } }), await db.employeeChangeRequest.count({ where: { organizationId: w.t.org.id, status: "PENDING" } })]).toEqual(before);
  });
});
