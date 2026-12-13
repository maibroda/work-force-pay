import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { d, eachDay, iso } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee, updateEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { createPeriod, createSupplementaryRun, runPayroll } from "@/server/services/payroll";
import { copyStatutoryRules } from "@/server/services/statutory";
import { isolatedOrg, uid } from "../helpers";

/**
 * Bulk onboarding 3b, slice 1a (docs/plans/bulk-onboarding-3b-staff.md, finding 6 and section 0): a person brought in by the workbook has the status ONBOARDING, which is NOT a
 * paying status. The pay run used to pay everyone who had not left, so a new status would have been paid by default; these tests pin that it is not. Everything here is invented.
 */
const YEAR = 2087;
const MONTH = 4;

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `onb.${role.toLowerCase()}.${tag}@onb.test`.toLowerCase(), name: `Onb ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** Its own company with two deployed guards who worked the whole month; the second has the given status. */
async function world(secondStatus: "ACTIVE" | "ONBOARDING") {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await actor(t.org.id, "HR_ADMIN", tag);
  const ops = await actor(t.org.id, "OPERATIONS", tag);
  const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
  const structure = await createStructure(payroll, {
    code: `ONB-${tag}`, name: `Onboarding structure ${tag}`, effectiveFrom: `${YEAR}-01-01`, activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Onb Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Onb Contract ${tag}`, startDate: `${YEAR}-01-01`, defaultStructureId: structure.id, operativeSharePct: 70 });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${YEAR}-01-01` });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Onb Site ${tag}`, approvedStrength: 2 });
  const guard = async (label: string) => {
    const e = await createEmployee(hr, { firstName: "Onb", lastName: `${label}${tag}`, employmentDate: `${YEAR - 1}-06-01`, categoryId: t.guardId });
    await deployEmployee(ops, { employeeId: e.id, beatId: beat.id, startDate: `${YEAR}-04-01` });
    await recordAttendance(ops, eachDay(d(`${YEAR}-04-01`), d(`${YEAR}-04-30`)).map((dt) => ({ employeeId: e.id, beatId: beat.id, date: iso(dt), status: "PRESENT" as const })));
    return e;
  };
  const paid = await guard("Paid");
  const second = await guard("Second");
  if (secondStatus === "ONBOARDING") await db.employee.update({ where: { id: second.id }, data: { status: "ONBOARDING" as never } });
  return { t, hr, payroll, paid, second };
}

describe("the pay run and the ONBOARDING status", () => {
  it("does not pay a person who is still onboarding, even one who has attendance in the month, and does pay the colleague beside them", async () => {
    const w = await world("ONBOARDING");
    const period = await createPeriod(w.payroll, YEAR, MONTH);
    const run = await runPayroll(w.payroll, period.id);
    const recs = await db.payrollRecord.findMany({ where: { runId: run.id } });
    expect(recs.map((r) => r.employeeId)).toContain(w.paid.id);
    expect(recs.map((r) => r.employeeId)).not.toContain(w.second.id);
  });

  it("pays the same person as soon as they are ACTIVE (so the test above fails for the status, not for something else)", async () => {
    const w = await world("ACTIVE");
    const period = await createPeriod(w.payroll, YEAR, MONTH);
    const run = await runPayroll(w.payroll, period.id);
    const recs = await db.payrollRecord.findMany({ where: { runId: run.id } });
    expect(recs.map((r) => r.employeeId).sort()).toEqual([w.paid.id, w.second.id].sort());
  });
});

describe("a supplementary payroll after the lock", () => {
  it("does not pay an earning entered for a person who is still onboarding, and pays the same earning for their active colleague", async () => {
    const w = await world("ONBOARDING");
    const period = await createPeriod(w.payroll, YEAR, MONTH);
    await runPayroll(w.payroll, period.id);
    await db.payrollPeriod.update({ where: { id: period.id }, data: { status: "LOCKED" } });
    for (const e of [w.paid, w.second]) await db.otherEarning.create({ data: { organizationId: w.t.org.id, employeeId: e.id, periodId: period.id, name: "Late bonus", amount: "10000", reason: "Invented bonus", status: "APPROVED", approvedBy: "Someone" } });
    const supp = await createSupplementaryRun(w.payroll, period.id, "Late bonus");
    const recs = await db.payrollRecord.findMany({ where: { runId: supp.id } });
    expect(recs.map((r) => r.employeeId)).toContain(w.paid.id);
    expect(recs.map((r) => r.employeeId)).not.toContain(w.second.id);
  });
});

describe("who can put a person into or out of ONBOARDING", () => {
  it("the add-employee route refuses it: a person is onboarding only because the onboarding workbook put them there", async () => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    await expect(createEmployee(hr, { firstName: "A", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId, status: "ONBOARDING" as never })).rejects.toThrow(/onboarding/i);
  });

  it("the edit route lets an onboarding person's details be corrected while the status stays ONBOARDING", async () => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    const e = await createEmployee(hr, { firstName: "A", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId });
    await db.employee.update({ where: { id: e.id }, data: { status: "ONBOARDING" as never } });
    const done = await updateEmployee(hr, e.id, { firstName: "Corrected", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId, status: "ONBOARDING" as never });
    expect(done.firstName).toBe("Corrected");
    expect(done.status).toBe("ONBOARDING");
  });

  it("the edit route cannot move someone out of ONBOARDING (the activation step does that, with a named person), nor into it", async () => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    const e = await createEmployee(hr, { firstName: "A", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId });
    await expect(updateEmployee(hr, e.id, { firstName: "A", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId, status: "ONBOARDING" as never })).rejects.toThrow(/onboarding/i);
    await db.employee.update({ where: { id: e.id }, data: { status: "ONBOARDING" as never } });
    await expect(updateEmployee(hr, e.id, { firstName: "A", lastName: "B", employmentDate: "2026-01-01", categoryId: t.officeId, status: "ACTIVE" })).rejects.toThrow(/onboarding/i);
    expect((await db.employee.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("ONBOARDING");
  });
});
