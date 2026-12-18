import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { eachDay, iso, monthEnd, monthStart } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee, findDuplicates } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { peopleCheck } from "@/server/services/payroll-precheck";
import { copyStatutoryRules } from "@/server/services/statutory";
import type { Ctx } from "@/lib/auth/context";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/payroll-precheck-duplicate-order.md. Two people who share a detail are listed LOWEST STAFF NUMBER FIRST, every time, whatever order the database returns the rows in,
 * so the People check and the pay run put a duplicate finding on the same person with the same wording. Everything runs in the test's OWN company.
 *
 * To make the database return the rows in the "wrong" order on purpose, the lower-numbered person's row is updated after the others were written: PostgreSQL then keeps the new
 * version of that row after the later ones, and a plain read (no ORDER BY) returns it last.
 */
async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `dupord.${role.toLowerCase()}.${tag}@dupord.test`.toLowerCase(), name: `Dupord ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
const numeric = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
/**
 * Edits `first`'s row until the database, asked with no ORDER BY, returns it AFTER `last`. An edit that changes an indexed column (the status, here away and back) writes a new version of
 * the row AND a new index entry, so the row comes back after the others whether the database reads the table or the index. It is checked, not assumed: PostgreSQL may reuse an earlier
 * free slot. Returns false when it could not be forced, and the test then skips itself rather than pass without proving anything.
 */
const forceAfter = async (orgId: string, first: string, last: string): Promise<boolean> => {
  for (let i = 0; i < 40; i++) {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Employee" WHERE "organizationId" = ${orgId}`;
    const ids = rows.map((r) => r.id);
    if (ids.indexOf(first) > ids.indexOf(last)) return true;
    await db.employee.update({ where: { id: first }, data: { status: "SUSPENDED", address: `moved ${i}` } });
    await db.employee.update({ where: { id: first }, data: { status: "ACTIVE" } });
  }
  return false;
};

describe("findDuplicates lists people lowest staff number first", () => {
  it("for a shared bank account, tax id and phone, even when the lowest number's row was written last", async (ctx) => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    const account = `71${String(Date.now()).slice(-8)}`;
    const make = (label: string) => createEmployee(hr, { firstName: "Dup", lastName: label + uid(), employmentDate: "2026-01-05", categoryId: t.guardId, bankName: "GTBank", accountNumber: account, accountName: "DUP TEST", taxId: `TIN${account}`, phone: "08031112222" });
    const a = await make("A");
    const b = await make("B");
    const c = await make("C");
    expect([a, b, c].map((e) => e.employeeNumber).sort(numeric)).toEqual([a, b, c].map((e) => e.employeeNumber)); // numbered in the order made
    if (!(await forceAfter(t.org.id, a.id, c.id))) return ctx.skip();
    const flags = await findDuplicates(hr);
    for (const type of ["BANK_ACCOUNT", "TAX_ID", "PHONE"] as const) {
      const f = flags.find((x) => x.type === type);
      expect(f, type).toBeTruthy();
      expect(f!.employees.map((e) => e.employeeNumber), type).toEqual([a, b, c].map((e) => e.employeeNumber));
    }
  }, 120_000);

  it("for a similar-name pair: the pair and its sentence list the lower staff number first", async (ctx) => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    const last = `Samename${uid()}`;
    const lower = await createEmployee(hr, { firstName: "Tunde", lastName: last, employmentDate: "2026-01-05", categoryId: t.guardId });
    const higher = await createEmployee(hr, { firstName: "Tundi", lastName: last, employmentDate: "2026-01-05", categoryId: t.guardId });
    if (!(await forceAfter(t.org.id, lower.id, higher.id))) return ctx.skip();
    const f = (await findDuplicates(hr)).find((x) => x.type === "NAME_SIMILAR");
    expect(f).toBeTruthy();
    expect(f!.employees.map((e) => e.employeeNumber)).toEqual([lower.employeeNumber, higher.employeeNumber]);
    expect(f!.value.startsWith("Tunde")).toBe(true);
  }, 120_000);

  it("restricted to some people, it still lists a group lowest first and only returns groups that include one of them", async (ctx) => {
    const t = await isolatedOrg();
    const hr = await actor(t.org.id, "HR_ADMIN", uid());
    const account = `72${String(Date.now()).slice(-8)}`;
    const make = (label: string, acct?: string) => createEmployee(hr, { firstName: "Dup", lastName: label + uid(), employmentDate: "2026-01-05", categoryId: t.guardId, ...(acct ? { bankName: "GTBank", accountNumber: acct, accountName: "DUP TEST" } : {}) });
    const a = await make("A", account);
    const b = await make("B", account);
    const other = await make("Other");
    if (!(await forceAfter(t.org.id, a.id, b.id))) return ctx.skip();
    const only = await findDuplicates(hr, [b.id]);
    expect(only.find((x) => x.type === "BANK_ACCOUNT")!.employees.map((e) => e.employeeNumber)).toEqual([a.employeeNumber, b.employeeNumber]);
    expect(await findDuplicates(hr, [other.id])).toEqual([]);
  }, 120_000);
});

describe("the People check and the pay run agree on who carries the duplicate finding", () => {
  it("even when the database returns the higher number first: same person, same wording", async (ctx) => {
    const t = await isolatedOrg();
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
    const tag = uid();
    const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
    const ops = await actor(t.org.id, "OPERATIONS", tag);
    const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
    const year = 2100;
    const month = 4;
    const from = iso(monthStart(year, month));
    const client = await createClient(admin, { name: `Dupord Client ${tag}` });
    const structure = await createStructure(admin, {
      code: `DO-${tag}`, name: `DO Structure ${tag}`, effectiveFrom: from, activate: true,
      components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
    });
    const contract = await createContract(admin, { clientId: client.id, name: `DO Contract ${tag}`, startDate: from, defaultStructureId: structure.id, operativeSharePct: 70, businessLine: "GUARDING" });
    await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 120000, effectiveFrom: from });
    const beat = await createBeat(admin, { contractId: contract.id, name: `DO Site ${tag}`, approvedStrength: 8 });
    const account = `73${String(Date.now()).slice(-8)}`;
    const hire = async (label: string) => {
      const emp = await createEmployee(admin, { firstName: "Dupord", lastName: `${label}${tag}`, employmentDate: from, categoryId: t.guardId, bankName: "GTBank", accountNumber: account, accountName: "DUPORD TEST" });
      await deployEmployee(ops, { employeeId: emp.id, beatId: beat.id, startDate: from });
      await recordAttendance(ops, eachDay(monthStart(year, month), monthEnd(year, month)).map((dt) => ({ employeeId: emp.id, beatId: beat.id, date: iso(dt), status: "PRESENT" as const })));
      return emp;
    };
    const first = await hire("First");
    const second = await hire("Second");
    if (!(await forceAfter(t.org.id, first.id, second.id))) return ctx.skip(); // the database now returns the second person before the first
    const period = await createPeriod(payroll, year, month);
    const check = await peopleCheck(payroll, period.id);
    const run = await runPayroll(payroll, period.id);
    const issues = await db.payrollValidationIssue.findMany({ where: { runId: run.id, code: "DUPLICATE_BANK_ACCOUNT" } });
    const finding = check.findings.find((f) => f.code === "DUPLICATE_BANK_ACCOUNT")!;
    expect(finding.employeeId).toBe(first.id); // the lower staff number
    expect(issues).toHaveLength(1);
    expect(issues[0].employeeId).toBe(first.id);
    expect(issues[0].message).toBe(finding.message);
    expect(finding.message).toContain(`${first.employeeNumber}, ${second.employeeNumber}`);
  }, 240_000);
});
