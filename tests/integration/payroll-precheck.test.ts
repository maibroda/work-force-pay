import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { eachDay, iso, monthEnd, monthStart } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { createOvertime } from "@/server/services/inputs";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { approveChange, requestChange } from "@/server/services/change-requests";
import { peopleCheck } from "@/server/services/payroll-precheck";
import { copyStatutoryRules } from "@/server/services/statutory";
import type { Ctx } from "@/lib/auth/context";
import { isolatedOrg, uid } from "../helpers";

/**
 * The People check (docs/plans/payroll-precheck.md) must say what the run would say, and must write nothing.
 * Key test: every finding about a paid person that the check shows appears in the run's own findings with the same code, severity and wording.
 */
/** A real user with the given role in the test's own company (the shared demo company is used by every other file, in parallel). */
async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `precheck.${role.toLowerCase()}.${tag}@precheck.test`.toLowerCase(), name: `Precheck ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

const pct = (arr: number[]) =>
  DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: arr[i], taxable: true, pensionable: c.pensionable }));

describe("People check before calculating", () => {
  it("shows the same findings, with the same codes, severity and wording, as the run it precedes — and writes nothing", async () => {
    // This test runs in its OWN company, never the shared demo company: it leaves an OPEN April 2100 payroll, and an open period like that in the shared company is seen by any
    // other file that asks "is there an open payroll after this one?" (holiday-adjustment-pay.test.ts does, and expects none). The rule books are copied from the demo company.
    const t = await isolatedOrg();
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
    const tag = uid();
    const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
    const ops = await actor(t.org.id, "OPERATIONS", tag);
    const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
    const hr = await actor(t.org.id, "HR_ADMIN", tag);
    const fin = await actor(t.org.id, "FINANCE", tag);
    const year = 2100; // a new company has no payroll periods, so there is no free year to search for
    const month = 4;
    const from = iso(monthStart(year, month));

    const client = await createClient(admin, { name: `Precheck Client ${tag}` });
    const structure = await createStructure(admin, { code: `PC-${tag}`, name: `PC Structure ${tag}`, effectiveFrom: from, activate: true, components: pct([10, 14, 15, 5, 15, 20, 2.5, 5, 13.5]) });
    const contract = await createContract(admin, { clientId: client.id, name: `PC Contract ${tag}`, startDate: from, defaultStructureId: structure.id, operativeSharePct: 70, businessLine: "GUARDING" });
    const cat = { id: t.guardId };
    await addContractRate(admin, { contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: 120000, effectiveFrom: from });
    const beat = await createBeat(admin, { contractId: contract.id, name: `PC Site ${tag}`, approvedStrength: 8 });

    const stamp = String(Date.now()).slice(-7);
    const hire = async (label: string, bank: { bankName?: string; accountNumber?: string; accountName?: string }) => {
      const emp = await createEmployee(admin, { firstName: "Precheck", lastName: `${label}${tag}`, employmentDate: from, categoryId: cat.id, ...bank });
      await deployEmployee(ops, { employeeId: emp.id, beatId: beat.id, startDate: from });
      await recordAttendance(ops, eachDay(monthStart(year, month), monthEnd(year, month)).map((dt) => ({ employeeId: emp.id, beatId: beat.id, date: iso(dt), status: "PRESENT" as const })));
      return emp;
    };
    const ok = (n: string) => ({ bankName: "GTBank", accountNumber: `71${stamp}${n}`, accountName: "PRECHECK TEST" });
    const clean = await hire("Clean", ok("1"));
    const noBank = await hire("NoBank", {});
    const shortAcct = await hire("Short", ok("3"));
    // the form refuses a short number, but old or imported records can hold one: write it directly
    await db.employee.update({ where: { id: shortAcct.id }, data: { accountNumber: "123456" } });
    const dupA = await hire("DupA", ok("4"));
    const dupB = await hire("DupB", ok("4"));
    const mover = await hire("Mover", ok("5"));
    const r = await requestChange(hr, mover.id, "BANK", { bankName: "Zenith Bank", accountNumber: `72${stamp}6`, accountName: "PRECHECK MOVER" }, "Employee opened a new account");
    await approveChange(fin, r.id, "Confirmed with the employee");
    const period = await createPeriod(payroll, year, month);
    // left on the 10th but has work recorded on every day of the month
    const leaver = await hire("Leaver", ok("8"));
    await db.employee.update({ where: { id: leaver.id }, data: { status: "EXITED", exitDate: new Date(Date.UTC(year, month - 1, 10)) } });
    // an overtime line waiting for approval (no person: it is a queue notice)
    await createOvertime(payroll, { employeeId: clean.id, beatId: beat.id, periodId: period.id, date: `${from.slice(0, 8)}03`, hours: 2, source: "MANUAL" });
    // nothing deployed and no personal rate
    const idle = await createEmployee(admin, { firstName: "Precheck", lastName: `Idle${tag}`, employmentDate: from, categoryId: cat.id, ...ok("7") });

    const counts = async () => ({
      runs: await db.payrollRun.count({ where: { organizationId: admin.orgId } }),
      records: await db.payrollRecord.count({ where: { organizationId: admin.orgId } }),
      issues: await db.payrollValidationIssue.count({ where: { run: { organizationId: admin.orgId } } }),
      audit: await db.auditLog.count({ where: { organizationId: admin.orgId } }),
    });
    const before = await counts();
    const check = await peopleCheck(payroll, period.id);
    const again = await peopleCheck(payroll, period.id);
    expect(await counts()).toEqual(before); // read-only
    expect(again.findings).toEqual(check.findings); // the same answer twice

    const mine = new Set([clean, noBank, shortAcct, dupA, dupB, mover, idle, leaver].map((e) => e.id));
    const of = (id: string) => check.findings.filter((f) => f.employeeId === id).map((f) => f.code).sort();
    expect(of(clean.id)).toEqual([]);
    expect(of(noBank.id)).toContain("BANK_MISSING");
    expect(of(shortAcct.id)).toContain("BANK_INVALID");
    // the finding sits on the lower staff number of the pair, every time (the database returns the pair in no fixed order)
    const [dupFirst, dupSecond] = [dupA, dupB].sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber, undefined, { numeric: true }));
    expect(of(dupFirst.id)).toContain("DUPLICATE_BANK_ACCOUNT");
    expect(of(dupSecond.id)).not.toContain("DUPLICATE_BANK_ACCOUNT");
    expect(of(mover.id)).toContain("BANK_RECENTLY_CHANGED");
    expect(check.findings.find((f) => f.code === "DUPLICATE_BANK_ACCOUNT")?.severity).toBe("CRITICAL"); // a shared bank account is the dangerous duplicate
    expect(of(idle.id)).toContain("NO_DEPLOYMENT");
    expect(of(leaver.id)).toContain("WORK_AFTER_EXIT");
    expect(check.findings.find((f) => f.code === "OVERTIME_PENDING")).toMatchObject({ employeeId: null, severity: "WARNING" });
    expect(check.peopleNeedingAttention).toBeGreaterThanOrEqual(5);
    expect(check.ready).toBe(false);

    const run = await runPayroll(payroll, period.id);
    const issues = await db.payrollValidationIssue.findMany({ where: { runId: run.id } });
    const figureFree = check.findings.filter((f) => f.employeeId && mine.has(f.employeeId));
    expect(figureFree.map((f) => f.code).sort()).toEqual(["BANK_INVALID", "BANK_MISSING", "BANK_RECENTLY_CHANGED", "DUPLICATE_BANK_ACCOUNT", "NO_DEPLOYMENT", "WORK_AFTER_EXIT"]); // one finding per fault, nothing for the clean person
    // the queue notice reads the same in the run
    const queue = check.findings.find((f) => f.code === "OVERTIME_PENDING")!;
    expect(issues.find((i) => i.code === "OVERTIME_PENDING")).toMatchObject({ message: queue.message, severity: queue.severity, category: queue.category, employeeId: null });
    for (const f of figureFree) {
      const hit = issues.find((i) => i.code === f.code && i.employeeId === f.employeeId);
      expect(hit, `${f.code} for ${f.employeeNumber} is in the run`).toBeTruthy();
      expect(hit!.severity).toBe(f.severity);
      expect(hit!.category).toBe(f.category);
      expect(hit!.message).toBe(f.message);
    }
  });

  it("shows nothing for a company with no faults, never another company's people, and refuses a role that may not see payroll", async () => {
    const t = await isolatedOrg();
    const payroll = t.ctx("PAYROLL_ADMIN");
    const p = await db.payrollPeriod.create({ data: { organizationId: t.org.id, year: 2035, month: 5, name: "May 2035", startDate: monthStart(2035, 5), endDate: monthEnd(2035, 5), status: "OPEN" } });
    await db.employee.create({
      data: {
        organizationId: t.org.id, employeeNumber: "ISO-1", firstName: "Iso", lastName: "Lated", employmentDate: monthStart(2035, 1), categoryId: t.guardId, status: "ACTIVE",
        bankName: "GTBank", accountNumber: "7300000001", accountName: "ISO LATED",
      },
    });
    await db.employeePayRate.create({ data: { organizationId: t.org.id, employeeId: (await db.employee.findFirstOrThrow({ where: { organizationId: t.org.id } })).id, monthlyGross: 90000, reason: "Test", approvedBy: "Test", effectiveFrom: monthStart(2035, 1) } });
    const check = await peopleCheck(payroll, p.id);
    expect(check.peopleChecked).toBe(1);
    expect(check.findings).toEqual([]);
    expect(check.peopleNeedingAttention).toBe(0);
    // this company has no rule books, so it is not "ready" even though its people are
    expect(check.ruleBooks.some((s) => s.state !== "OK")).toBe(true);
    expect(check.ready).toBe(false);

    // another company's period cannot be looked at
    const other = await isolatedOrg();
    await expect(peopleCheck(other.ctx("PAYROLL_ADMIN"), p.id)).rejects.toThrow(/not found/i);
    // and the check never lists another company's people (the shared test company has many)
    const mine = await peopleCheck(payroll, p.id);
    expect(mine.findings.every((f) => f.employeeId === null || f.employeeNumber === "ISO-1")).toBe(true);
    // a role without payroll.view is refused
    await expect(peopleCheck(t.ctx("EMPLOYEE"), p.id)).rejects.toThrow();
  });
});
