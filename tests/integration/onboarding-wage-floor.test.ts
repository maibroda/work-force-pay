import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { buildTemplate } from "@/lib/bulk-onboarding/template";
import { checkOnboardingBatch, listOnboardingIssues, onboardingErrorReportCsv, setOnboardingEnabled, uploadOnboardingFile } from "@/server/services/onboarding-batch";
import { loadWageFloorReference } from "@/server/services/onboarding-wage-floor";
import { createStructure } from "@/server/services/structures";
import { isolatedOrg, uid } from "../helpers";

/**
 * Bulk onboarding 3b-3, the wage-floor warning (docs/plans/minimum-wage-onboarding-warning.md; the founder's six answers of 2026-12-17). It WARNS and nothing else: the upload stays READY, no error is
 * added and nothing is posted. Everything runs in the test's OWN companies. The figures are invented test figures, not the law: national 70,000.00 a month, Lagos 85,000.00. The company already holds
 * client LBP with a contract rate for Guard of 95,000.00 at the contract's 70% share, so a guard at a Lagos site would be paid 66,500.00.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function company(rule: { national: string; lagos: string; version: string } | null, rate: string) {
  const t = await isolatedOrg();
  const org = t.org.id;
  for (const g of ["Guard", "Supervisor", "Team Lead"]) await db.employeeCategory.create({ data: { organizationId: org, code: `OB-${g.toUpperCase().replace(/\W/g, "")}`, name: g } });
  const payroll = t.ctx("PAYROLL_ADMIN");
  const tag = uid();
  const structure = await createStructure(payroll, {
    code: `OW-${tag}`, name: `Ow structure ${tag}`, effectiveFrom: "2020-01-01", activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await db.client.create({ data: { organizationId: org, code: "LBP", name: "Lagoon Bank Plc" } });
  const contract = await db.contract.create({ data: { organizationId: org, clientId: client.id, contractNumber: "LBP-2026-001", name: "Guarding", startDate: day("2026-01-01"), operativeSharePct: "70" } });
  const guard = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: org, name: "Guard" } });
  await db.contractRate.create({ data: { organizationId: org, contractId: contract.id, categoryId: guard.id, salaryStructureId: structure.id, agreedRate: rate, effectiveFrom: day("2026-01-01") } });
  if (rule) {
    await db.minimumWageRule.create({
      data: {
        organizationId: org, version: rule.version, monthlyAmount: rule.national, effectiveFrom: day("2024-07-19"), countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "", createdBy: "Test",
        stateAmounts: { create: [{ state: "Lagos", monthlyAmount: rule.lagos }] },
      },
    });
  }
  await setOnboardingEnabled(t.ctx("COMPANY_ADMIN"), true);
  return { ...t, payroll };
}

describe("the wage-floor warning in a real upload and check", () => {
  let t: Awaited<ReturnType<typeof company>>;
  let other: Awaited<ReturnType<typeof company>>;
  let sample: Buffer;
  let batchId: string;
  const counts = async (orgId: string) => ({
    clients: await db.client.count({ where: { organizationId: orgId } }),
    beats: await db.beat.count({ where: { organizationId: orgId } }),
    employees: await db.employee.count({ where: { organizationId: orgId } }),
    structures: await db.salaryStructure.count({ where: { organizationId: orgId } }),
    contracts: await db.contract.count({ where: { organizationId: orgId } }),
    payRates: await db.employeePayRate.count({ where: { organizationId: orgId } }),
    contractRates: await db.contractRate.count({ where: { organizationId: orgId } }),
    rules: await db.minimumWageRule.count({ where: { organizationId: orgId } }),
  });

  beforeAll(async () => {
    t = await company({ national: "70000", lagos: "85000", version: "OW-MINE" }, "95000");
    // another company with a different rule and a different rate: neither may leak into the first company's check
    other = await company({ national: "999999", lagos: "999999", version: "OW-OTHER" }, "1000");
    sample = await buildTemplate({ sample: true });
  }, 240_000);

  it("warns on each Lagos guard paid below the Lagos floor, keeps the upload READY, and posts nothing", async () => {
    const before = await counts(t.org.id);
    const b = await uploadOnboardingFile(t.payroll, { fileName: "sample.xlsx", bytes: sample });
    batchId = b.id;
    expect(b.status).toBe("READY");
    expect(b.errorCount).toBe(0);
    const issues = await listOnboardingIssues(t.payroll, b.id, { severity: "WARNING" });
    // the site over quota, and seven guards below the floor; guards whose client and grade have no contract rate in this company also get their own "no contract rate" warning
    const noRate = issues.issues.filter((i) => i.code === "NO_CONTRACT_RATE").length;
    expect(noRate).toBe(6); // the six guards of the client the company holds no rate for; the other seven (rate in force) are not warned
    expect(b.warningCount - noRate).toBe(1 + 7);
    const below = issues.issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE");
    expect(below.map((i) => i.row)).toEqual([2, 3, 4, 5, 7, 8, 9]);
    expect(below[0]).toMatchObject({ sheet: "GUARDS", severity: "WARNING" });
    expect(below[0].message).toContain("NGN 66,500.00");
    expect(below[0].message).toContain("NGN 18,500.00 below");
    expect(below[0].message).toContain("(rule OW-MINE)");
    expect(await counts(t.org.id)).toEqual(before);
  }, 180_000);

  it("says the figure has not been verified, because this company has no bureau to sign it", async () => {
    const issues = await listOnboardingIssues(t.payroll, batchId, { severity: "WARNING" });
    const below = issues.issues.filter((x) => x.code === "BELOW_MINIMUM_WAGE");
    expect(below).toHaveLength(7);
    for (const i of below) expect(i.message).toContain("This figure has not been verified.");
  });

  it("keeps what the check covered with the upload, so a guard it could not compare never looks like a pass", async () => {
    const batch = await db.onboardingBatch.findUniqueOrThrow({ where: { id: batchId } });
    expect((batch.summary as { wageFloor?: unknown }).wageFloor).toEqual({ state: "ON", compared: 8, warned: 7, noRate: 6, components: 0, noRule: 0, existing: 0, left: 0 });
  });

  it("puts the warnings in the error report, and no personal value in them", async () => {
    const csv = await onboardingErrorReportCsv(t.payroll, batchId);
    expect(csv).toContain("below the statutory minimum wage");
    for (const secret of ["Adeyemi", "Tunde", "0100000001", "00000000001", "08030000001"]) expect(csv, secret).not.toContain(secret);
    const audit = await db.auditLog.findMany({ where: { organizationId: t.org.id, entity: "OnboardingBatch" } });
    for (const secret of ["Adeyemi", "0100000001", "00000000001"]) expect(JSON.stringify(audit), secret).not.toContain(secret);
  });

  it("reads only this company's rule and rates: the other company's floor and rate never reach it", async () => {
    const mine = await loadWageFloorReference(t.org.id);
    expect(mine.rules.map((r) => r.rule.version)).toEqual(["OW-MINE"]);
    expect(mine.rates.map((r) => r.agreedRate)).toEqual([9_500_000]);
    const theirs = await loadWageFloorReference(other.org.id);
    expect(theirs.rules.map((r) => r.rule.version)).toEqual(["OW-OTHER"]);
    expect(theirs.rates.map((r) => r.agreedRate)).toEqual([100_000]);
    // and the other company's own check uses its own figures: a 1,000.00 rate x 70% against its own floor
    const b = await uploadOnboardingFile(other.payroll, { fileName: "sample.xlsx", bytes: sample });
    const below = (await listOnboardingIssues(other.payroll, b.id, { severity: "WARNING" })).issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE");
    expect(below).toHaveLength(8); // its floor of 999,999.00 is above even the supervisor's personal gross of 230,000.00
    expect(below[0].message).toContain("(rule OW-OTHER)");
    expect(below[0].message).toContain("NGN 700.00");
  }, 180_000);

  it("a company that has switched the requirement off gets no warning, and the upload says so", async () => {
    await db.organization.update({ where: { id: t.org.id }, data: { minimumWageApplies: false } });
    const b = await checkOnboardingBatch(t.payroll, batchId);
    const issues = await listOnboardingIssues(t.payroll, b.id, { severity: "WARNING" });
    expect(issues.issues.some((i) => i.code === "BELOW_MINIMUM_WAGE")).toBe(false);
    expect((await db.onboardingBatch.findUniqueOrThrow({ where: { id: batchId } })).summary).toMatchObject({ wageFloor: { state: "OFF", warned: 0, compared: 0 } });
    await db.organization.update({ where: { id: t.org.id }, data: { minimumWageApplies: true } });
  }, 120_000);

  it("a company with no rule gets no warning, and the upload says so", async () => {
    const none = await company(null, "95000");
    const b = await uploadOnboardingFile(none.payroll, { fileName: "sample.xlsx", bytes: sample });
    expect(b.status).toBe("READY");
    const noRate = (await listOnboardingIssues(none.payroll, b.id, { severity: "WARNING" })).issues.filter((i) => i.code === "NO_CONTRACT_RATE").length;
    expect(b.warningCount - noRate).toBe(1); // only the site over quota (no rule, so no wage warning); the "no contract rate" warnings are counted apart
    expect((await db.onboardingBatch.findUniqueOrThrow({ where: { id: b.id } })).summary).toMatchObject({ wageFloor: { state: "NO_RULE", warned: 0 } });
  }, 180_000);

  it("a contract rate entered after the first check is read at the next check", async () => {
    const guardCat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: t.org.id, name: "Guard" } });
    const contract = await db.contract.findFirstOrThrow({ where: { organizationId: t.org.id } });
    const structure = await db.salaryStructure.findFirstOrThrow({ where: { organizationId: t.org.id } });
    // a raise of the agreed rate from 2026-11-01 lifts the Lagos guards to 100,000.00 x 70% = 70,000.00, still below Lagos 85,000.00
    await db.contractRate.create({ data: { organizationId: t.org.id, contractId: contract.id, categoryId: guardCat.id, salaryStructureId: structure.id, agreedRate: "100000", effectiveFrom: day("2026-11-01") } });
    const b = await checkOnboardingBatch(t.payroll, batchId);
    const below = (await listOnboardingIssues(t.payroll, b.id, { severity: "WARNING" })).issues.filter((i) => i.code === "BELOW_MINIMUM_WAGE");
    expect(below).toHaveLength(7);
    expect(below[0].message).toContain("NGN 70,000.00 for a full month");
    expect(below[0].message).toContain("NGN 15,000.00 below");
  }, 120_000);
});
