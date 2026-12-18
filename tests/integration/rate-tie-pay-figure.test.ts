import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { num } from "@/lib/money";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { createEmployee } from "@/server/services/employees";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { createStructure } from "@/server/services/structures";
import { ctxFor, uid } from "../helpers";

/**
 * docs/plans/unordered-reads-fixes.md, part A, a pay figure end to end: two personal pay rates for one person that start on the SAME day. The normal entry route refuses this, but nothing in the
 * database does (a double-submit, or a start date equal to a rate already closed), so the pay run must not depend on the order the database returns them in. The rate ENTERED LAST applies.
 * An office employee, April 2092 (30 days; a month no other test uses, because the demo company is shared), the whole month at one rate: 300,000.00 entered first, 360,000.00 entered last (and given the LOWER id, so an id fallback would pick the wrong one).
 * Earned gross is 360,000.00 whichever row the database returns first. Everything here is invented.
 */
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(0.06); // nine earnings lines each rounded to the kobo

describe("two personal pay rates that start on the same day", () => {
  it("pays the one entered last, whichever the database returns first", async () => {
    const tag = uid();
    const hr = await ctxFor("HR_ADMIN");
    const payroll = await ctxFor("PAYROLL_ADMIN");
    const cat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: hr.orgId, code: "GUARD" } });
    const structure = await createStructure(payroll, {
      code: `RT-${tag}`, name: `Rate tie ${tag}`, effectiveFrom: "2035-01-01", activate: true,
      components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
    });
    const e = await createEmployee(hr, { firstName: "Rt", lastName: `Tie${tag}`, employmentDate: "2035-01-01", categoryId: cat.id, bankName: "GTBank", accountNumber: `79${String(Date.now()).slice(-7)}1`, accountName: `RT TIE ${tag}` });
    const base = { organizationId: hr.orgId, employeeId: e.id, structureCode: structure.code, reason: "Tie test", approvedBy: "Someone", effectiveFrom: new Date("2036-01-01T00:00:00Z"), effectiveTo: null };
    // the 300,000.00 row is inserted first (so the database returns it first), but the 360,000.00 row has the later createdAt: that is the one entered last
    await db.employeePayRate.create({ data: { ...base, id: `z-first-${tag}`, monthlyGross: "300000", createdAt: new Date("2036-01-01T09:00:00Z") } });
    await db.employeePayRate.create({ data: { ...base, id: `a-last-${tag}`, monthlyGross: "360000", createdAt: new Date("2036-01-01T11:00:00Z") } });
    const period = await createPeriod(payroll, 2092, 4);
    const run = await runPayroll(payroll, period.id);
    const rec = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id, employeeId: e.id } });
    near(num(rec.earnedGross), 360000);
  }, 120_000);
});
