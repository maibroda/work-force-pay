import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import type { Role } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { commitEmployeeImport, previewEmployeeImport } from "@/server/services/employee-import";
import { approvePayRate, proposePayRate, recordProposal } from "@/server/services/pay-rate-proposals";
import { loadRateBook } from "@/server/services/rates";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { peopleCheck } from "@/server/services/payroll-precheck";
import { copyStatutoryRules } from "@/server/services/statutory";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/csv-import-pay-rate-expiry.md (the founder's answers of 2026-12-18): a personal gross from the employee CSV import always has an end date, and a pay rate that is about to end is
 * a warning in the People check and in the run, with the same code, severity and wording. Every test runs in its OWN company (never the shared demo company: tests that open payroll periods
 * there break holiday-adjustment-pay.test.ts). Invented people only.
 */
const person = (orgId: string, role: Role, n = 1): Ctx => ({ userId: `${orgId}-${role}-${n}`, orgId, role, name: `${role} ${n}`, email: `${role.toLowerCase()}${n}@${orgId}.test`, employeeId: null });
const base = (categoryId: string, n: string) => ({ firstName: "A", lastName: n, employmentDate: "2026-11-01", categoryId });
const day = (s: string) => new Date(`${s}T00:00:00Z`);

describe("an IMPORT proposal always has an end date; the other ways in are unchanged", () => {
  it("refuses an import proposal with no end date, and accepts one with an end date", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const a = await createEmployee(hr, base(t.officeId, "NoEnd"));
    const b = await createEmployee(hr, base(t.officeId, "WithEnd"));
    const input = (employeeId: string, effectiveTo?: string) => ({ employeeId, monthlyGross: "250000", reason: "Set in the bulk import", effectiveFrom: "2026-11-01", ...(effectiveTo ? { effectiveTo } : {}) });
    await expect(db.$transaction((tx) => recordProposal(hr, tx, input(a.id), "IMPORT"))).rejects.toThrow(/needs an expiry date/i);
    expect(await db.payRateProposal.count({ where: { employeeId: a.id } })).toBe(0);
    const ok = await db.$transaction((tx) => recordProposal(hr, tx, input(b.id, "2099-12-31"), "IMPORT"));
    expect(ok.effectiveTo?.toISOString().slice(0, 10)).toBe("2099-12-31");
    // an end date that is not after the start is refused for the import as for every source
    const c = await createEmployee(hr, base(t.officeId, "Backwards"));
    await expect(db.$transaction((tx) => recordProposal(hr, tx, input(c.id, "2026-11-01"), "IMPORT"))).rejects.toThrow(/after the day/i);
  });

  it("still accepts a proposal with no end date from the employee's record (MANUAL) and from adding an employee (NEW_EMPLOYEE)", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const added = await createEmployee(hr, { ...base(t.officeId, "Added"), monthlyGross: "250000" });
    expect(await db.payRateProposal.findFirstOrThrow({ where: { employeeId: added.id } })).toMatchObject({ source: "NEW_EMPLOYEE", effectiveTo: null });
    const other = await createEmployee(hr, base(t.officeId, "Manual"));
    const m = await proposePayRate(hr, { employeeId: other.id, monthlyGross: "180000", reason: "Office staff on a personal gross", effectiveFrom: "2026-11-01" });
    expect(m).toMatchObject({ source: "MANUAL", effectiveTo: null });
  });
});

describe("the bulk import with a Pay Ends column", () => {
  const header = "First Name,Last Name,Employment Date,Category,Monthly Gross,Salary Structure,Pay Ends";
  it("makes a pending proposal that ends on the given day, makes none for a gross with no end date, and approval ends the pay rate on that day", async () => {
    const t = await isolatedOrg();
    await db.salaryStructure.create({ data: { organizationId: t.org.id, code: "OFFICE", name: "Office", status: "ACTIVE", effectiveFrom: new Date("2026-01-01") } });
    const hr = person(t.org.id, "HR_ADMIN");
    const csv = [header, "Ada,Ends,01/11/2026,OFF,250000,office,31/12/2099", "Bola,NoEnd,01/11/2026,OFF,180000,office,", "Chi,Neither,01/11/2026,OFF,,,"].join("\n");
    const preview = await previewEmployeeImport(hr, csv);
    expect(preview.summary.errors).toBe(0);
    expect(preview.rows[1].warnings.join(" ")).toMatch(/Pay Ends/);
    const result = await commitEmployeeImport(hr, { csv, fileName: "ends.csv" });
    expect(result.imported).toBe(3);
    const props = await db.payRateProposal.findMany({ where: { organizationId: t.org.id }, include: { employee: true } });
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ status: "PENDING", source: "IMPORT", reason: "Set in the bulk import" });
    expect(props[0].employee.lastName).toBe("Ends");
    expect(props[0].effectiveTo?.toISOString().slice(0, 10)).toBe("2099-12-31");
    expect(await db.employee.count({ where: { organizationId: t.org.id } })).toBe(3); // the row with no end date is still a person

    await approvePayRate(person(t.org.id, "PAYROLL_ADMIN"), props[0].id);
    const rate = await db.employeePayRate.findFirstOrThrow({ where: { employeeId: props[0].employeeId } });
    expect(rate.effectiveTo?.toISOString().slice(0, 10)).toBe("2099-12-31");
    // the pay run reads the rate through the rate book: in force on the last day, gone the day after
    const book = await loadRateBook(db, t.org.id, day("2099-12-01"), day("2100-01-31"), 70);
    expect(book.employeePayRate(props[0].employeeId, day("2099-12-31"))).toBeTruthy();
    expect(book.employeePayRate(props[0].employeeId, day("2100-01-01"))).toBeFalsy();
  });
});

describe("a pay rate that is about to end is a warning, the same in the People check and in the run", () => {
  it("flags the rates that end in the period or the next one and have no successor, and nobody else", async () => {
    const t = await isolatedOrg();
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
    const tag = uid();
    const actor = async (role: Role): Promise<Ctx> => {
      const u = await db.user.create({ data: { organizationId: t.org.id, email: `ending.${role.toLowerCase()}.${tag}@ending.test`.toLowerCase(), name: `Ending ${role}`, role, passwordHash: "x" } });
      return { userId: u.id, orgId: t.org.id, role, name: u.name, email: u.email, employeeId: null };
    };
    const admin = await actor("COMPANY_ADMIN");
    const payroll = await actor("PAYROLL_ADMIN");
    const stamp = String(Date.now()).slice(-7);
    let n = 0;
    const hire = async (label: string) => {
      n += 1;
      return createEmployee(admin, { firstName: "Ending", lastName: `${label}${tag}`, employmentDate: "2099-01-01", categoryId: t.officeId, bankName: "GTBank", accountNumber: `73${stamp}${n}`, accountName: `ENDING ${label}` });
    };
    const give = (employeeId: string, from: string, to: string | null) =>
      db.employeePayRate.create({ data: { organizationId: t.org.id, employeeId, monthlyGross: "250000", reason: "Test", approvedBy: "Test", effectiveFrom: day(from), effectiveTo: to ? day(to) : null } });

    const inPeriod = await hire("InPeriod"); // ends 20 April, the period being checked
    const nextPeriod = await hire("NextPeriod"); // ends 31 May, the period after
    const tooLate = await hire("TooLate"); // ends 30 June: beyond the look-ahead
    const replaced = await hire("Replaced"); // ends 30 April but a new rate starts 1 May
    const open = await hire("Open"); // no end date
    const longAgo = await hire("LongAgo"); // ended in March
    await give(inPeriod.id, "2099-01-01", "2100-04-20");
    await give(nextPeriod.id, "2099-01-01", "2100-05-31");
    await give(tooLate.id, "2099-01-01", "2100-06-30");
    await give(replaced.id, "2099-01-01", "2100-04-30");
    await give(replaced.id, "2100-05-01", null);
    await give(open.id, "2099-01-01", null);
    await give(longAgo.id, "2099-01-01", "2100-03-31");

    const period = await createPeriod(payroll, 2100, 4);
    const before = { runs: await db.payrollRun.count({ where: { organizationId: t.org.id } }), audit: await db.auditLog.count({ where: { organizationId: t.org.id } }) };
    const check = await peopleCheck(payroll, period.id);
    expect({ runs: await db.payrollRun.count({ where: { organizationId: t.org.id } }), audit: await db.auditLog.count({ where: { organizationId: t.org.id } }) }).toEqual(before); // still writes nothing

    const flagged = check.findings.filter((f) => f.code === "PAY_RATE_ENDING");
    expect(flagged.map((f) => f.employeeId).sort()).toEqual([inPeriod.id, nextPeriod.id].sort());
    for (const f of flagged) expect(f).toMatchObject({ severity: "WARNING", category: "SALARY" });
    expect(flagged.find((f) => f.employeeId === inPeriod.id)?.message).toContain("2100-04-20");
    expect(flagged.find((f) => f.employeeId === nextPeriod.id)?.message).toContain("2100-05-31");
    // a warning only: it does not stop the check being ready for those people, and no other person is flagged for it
    expect(check.findings.filter((f) => f.code === "PAY_RATE_ENDING" && [tooLate.id, replaced.id, open.id, longAgo.id].includes(f.employeeId ?? ""))).toEqual([]);

    // the run says the same thing, in the same words
    const run = await runPayroll(payroll, period.id);
    const issues = await db.payrollValidationIssue.findMany({ where: { runId: run.id, code: "PAY_RATE_ENDING" } });
    expect(issues.map((i) => i.employeeId).sort()).toEqual([inPeriod.id, nextPeriod.id].sort());
    for (const f of flagged) {
      const hit = issues.find((i) => i.employeeId === f.employeeId)!;
      expect(hit.severity).toBe(f.severity);
      expect(hit.category).toBe(f.category);
      expect(hit.message).toBe(f.message);
    }
  }, 120_000);
});
