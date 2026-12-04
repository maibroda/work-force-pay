import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee } from "@/server/services/operations";
import { isolatedOrg, uid } from "./helpers";

/** A real user (so people are told apart by user id, as the approval rules need) with the given role, in the given company. */
export async function attendanceActor(orgId: string, role: Ctx["role"], tag: string, n = 1): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `att.${role.toLowerCase()}${n}.${tag}@att.test`.toLowerCase(), name: `Att ${role} ${n}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/**
 * A company of its own (the seeded demo company is shared by every test file) with the people and records attendance tests need: an administrator, HR, two Operations users, payroll, finance,
 * an auditor, a client with a contract and two sites, and two guards deployed to the first site since the year before `year`. Invented data only.
 */
export async function attendanceWorld(year: number) {
  const t = await isolatedOrg();
  const tag = uid();
  const admin = await attendanceActor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await attendanceActor(t.org.id, "HR_ADMIN", tag);
  const ops = await attendanceActor(t.org.id, "OPERATIONS", tag, 1);
  const ops2 = await attendanceActor(t.org.id, "OPERATIONS", tag, 2);
  const payroll = await attendanceActor(t.org.id, "PAYROLL_ADMIN", tag);
  const fin = await attendanceActor(t.org.id, "FINANCE", tag);
  const auditor = await attendanceActor(t.org.id, "AUDITOR", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Att PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `ATT-${tag}`,
    name: `Att structure ${tag}`,
    effectiveFrom: `${year}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Att Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Att Contract ${tag}`, startDate: `${year}-01-01`, defaultStructureId: structure.id, operativeSharePct: 45 });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${year}-01-01` });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Att Site ${tag}`, approvedStrength: 5 });
  const other = await createBeat(admin, { contractId: contract.id, name: `Att Other ${tag}`, approvedStrength: 5 });
  const mk = async (n: string) => {
    const e = await createEmployee(hr, {
      firstName: "Att",
      lastName: `${n}${tag}`,
      employmentDate: `${year - 1}-06-01`,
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
    await deployEmployee(ops, { employeeId: e.id, beatId: beat.id, startDate: `${year - 1}-07-01`, shift: "DAY" });
    return e;
  };
  const emp = await mk("A");
  const emp2 = await mk("B");
  return { t, tag, admin, hr, ops, ops2, payroll, fin, auditor, client, contract, beat, other, emp, emp2 };
}
export type AttendanceWorld = Awaited<ReturnType<typeof attendanceWorld>>;
