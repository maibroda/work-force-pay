import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { copyStatutoryRules } from "@/server/services/statutory";
import { createStructure } from "@/server/services/structures";
import { isolatedOrg, uid } from "../helpers";

/**
 * People Suite, step S0 (docs/plans/core-suite-isolation.md): payroll for 1,000 MONTHLY-SALARIED people finishes inside the project's limit (rule 12: 3,000 people in 10 minutes, so
 * 1,000 must take far less), in a company that has NO client, NO contract, NO site and NO shift: only employees on personal pay rates. That is the standalone Workforce + HR + Payroll
 * case the People Suite is sold as; the hourly test (hourly-performance.test.ts) covers the other pay basis. It checks the timing, then that every person got the gross their pay rate says
 * and that nothing blocks. Pay rates are INVENTED (70,000 to 1,999,000 a month, spread evenly); nobody is real.
 * The measured time is printed on the error stream and, when WFP_PERF_REPORT names a file, appended to it.
 */
const PEOPLE = 1_000;
const LIMIT_MS = 10 * 60 * 1000 / 3; // the 3,000-in-10-minutes rule, scaled to 1,000 people
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const chunks = <T>(rows: T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
const gross = (n: number) => 70_000 + ((n * 1_931) % 1_930) * 1_000; // 70,000 to 1,999,000, a spread that repeats no pattern a reader could guess
const report = (line: string) => {
  console.error(line);
  if (process.env.WFP_PERF_REPORT) appendFileSync(process.env.WFP_PERF_REPORT, `${line}\n`);
};

let orgId: string;
let ctx: Parameters<typeof runPayroll>[0];
let structureCode: string;

beforeAll(async () => {
  const t = await isolatedOrg();
  orgId = t.org.id;
  const user = await db.user.create({ data: { organizationId: orgId, email: `scale.${uid()}@perf.test`.toLowerCase(), name: "Payroll Officer", role: "PAYROLL_ADMIN", passwordHash: "x" } });
  ctx = { userId: user.id, orgId, role: "PAYROLL_ADMIN", name: user.name, email: user.email, employeeId: null };
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, orgId));
  const structure = await createStructure(ctx, {
    code: `SCALE-${uid()}`, name: "Standalone scale structure", effectiveFrom: "2040-01-01", activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  structureCode = structure.code;
  const people = Array.from({ length: PEOPLE }, (_, i) => ({ id: randomUUID(), n: i + 1 }));
  for (const part of chunks(people, 1000))
    await db.employee.createMany({ data: part.map((p) => ({ id: p.id, organizationId: orgId, employeeNumber: `SC-${String(p.n).padStart(5, "0")}`, firstName: "Scale", lastName: `Person${p.n}`, employmentDate: day("2040-01-01"), categoryId: t.officeId, departmentId: t.deptId, status: "ACTIVE" as const, bankName: "GTBank", accountNumber: `8${String(p.n).padStart(9, "0")}`, accountName: `Scale Person ${p.n}`, stateOfResidence: "Lagos" })) });
  for (const part of chunks(people, 1000))
    await db.employeePayRate.createMany({ data: part.map((p) => ({ organizationId: orgId, employeeId: p.id, monthlyGross: String(gross(p.n)), structureCode, reason: "scale test", approvedBy: "scale approver", effectiveFrom: day("2040-01-01") })) });
}, 300_000);

describe(`payroll for ${PEOPLE.toLocaleString("en")} monthly-salaried people with no client, contract or site finishes inside the limit (rule 12, scaled)`, () => {
  let runId = "";

  it("has no client, contract, site or deployment in the company, so nothing optional can be what makes it work", async () => {
    expect(await db.employee.count({ where: { organizationId: orgId } })).toBe(PEOPLE);
    expect(await db.client.count({ where: { organizationId: orgId } })).toBe(0);
    expect(await db.contract.count({ where: { organizationId: orgId } })).toBe(0);
    expect(await db.beat.count({ where: { organizationId: orgId } })).toBe(0);
    expect(await db.deployment.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("the first calculation pays all of them inside the limit", async () => {
    const periodId = (await createPeriod(ctx, 2041, 3)).id;
    const started = performance.now();
    const run = await runPayroll(ctx, periodId);
    const ms = performance.now() - started;
    runId = run.id;
    report(`PERFORMANCE monthly-salaried payroll, no client or contract: ${PEOPLE} people, first calculation ${(ms / 1000).toFixed(1)} s (limit ${LIMIT_MS / 1000} s)`);
    expect(ms).toBeLessThan(LIMIT_MS);
    expect(run.employeeCount).toBe(PEOPLE);
  }, LIMIT_MS + 120_000);

  it("every one of them is paid the gross their pay rate says, and nothing blocks the run", async () => {
    expect(await db.payrollRecord.count({ where: { runId } })).toBe(PEOPLE);
    const off = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "PayrollRecord" r JOIN "EmployeePayRate" p ON p."employeeId" = r."employeeId" WHERE r."runId" = ${runId} AND abs(r."earnedGross" - p."monthlyGross") > 0.06`;
    expect(Number(off[0].n)).toBe(0);
    expect(await db.payrollValidationIssue.count({ where: { runId, severity: "CRITICAL" } })).toBe(0);
    // the identity every record must satisfy: gross = net + PAYE + employee pension + other deductions (to the kobo)
    const broken = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "PayrollRecord" WHERE "runId" = ${runId} AND abs("earnedGross" - ("netPay" + "totalDeductions")) > 0.06`;
    expect(Number(broken[0].n)).toBe(0);
  }, 300_000);
});
