import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { createMinimumWageRule, proposeRelease, publishRelease, verifyRelease } from "@/server/services/rule-library";
import { copyStatutoryRules, createEmployerCostRule, createPayrollRule, createPensionRule, createTaxRuleVersion } from "@/server/services/statutory";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/unverified-rule-label.md, part 2: a NEW rule version may not be dated back into a month whose payroll is already approved.
 * The check already exists for a version added to fill a gap; these cases are the ordinary new version and the bureau's publication. Invented data only.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const BACK = "2026-03-01";
const AFTER = "2026-07-01";

async function company(juneStatus: "APPROVED" | "OPEN" = "APPROVED") {
  const t = await isolatedOrg();
  const admin = t.ctx("COMPANY_ADMIN");
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-06", year: 2026, month: 6, startDate: d("2026-06-01"), endDate: d("2026-06-30"), status: juneStatus } });
  return { t, admin };
}

type Make = (by: Ctx, effectiveFrom: string) => Promise<unknown>;
const KINDS: Array<{ name: string; make: Make; open: (orgId: string) => Promise<number> }> = [
  {
    name: "PAYE",
    make: (by, effectiveFrom) =>
      createTaxRuleVersion(by, { code: "NG-PAYE-NTA2025", name: "Test PAYE", version: `T-${uid()}`, effectiveFrom, bands: [{ lowerBound: 0, upperBound: null, rate: 10 }], reliefs: [], exemptions: [] }),
    open: (organizationId) => db.taxRule.count({ where: { organizationId, effectiveTo: null } }),
  },
  {
    name: "pension",
    make: (by, effectiveFrom) => createPensionRule(by, { version: `T-${uid()}`, employeeRate: 8, employerRate: 11, pensionableCodes: ["BASIC", "HOUSING", "TRANSPORT"], effectiveFrom }),
    open: (organizationId) => db.pensionRule.count({ where: { organizationId, effectiveTo: null } }),
  },
  {
    name: "payroll (holds the NHF rate)",
    make: (by, effectiveFrom) =>
      createPayrollRule(by, { version: `T-${uid()}`, prorationBasis: "CALENDAR_DAYS", defaultOperativeSharePct: 70, standardHoursPerDay: 12, overtimeMultiplier: 1.5, maxOvertimeHoursPerMonth: 60, maxDeductionPctOfGross: 33.33, hourlyAverageWeekday: true, hourlyAverageWeekend: true, hourlyAverageHoliday: true, effectiveFrom }),
    open: (organizationId) => db.payrollRule.count({ where: { organizationId, effectiveTo: null } }),
  },
  {
    name: "employer contribution",
    make: (by, effectiveFrom) =>
      createEmployerCostRule(by, { version: `T-${uid()}`, itfPct: 1, nsitfPct: 1, insurancePct: 7.5, uniformKitsPct: 25, recruitmentTrainingPct: 10.5, leaveRelieverPct: 22, outsourcingLeaveAllowancePct: 20, effectiveFrom }),
    open: (organizationId) => db.employerCostRule.count({ where: { organizationId, effectiveTo: null } }),
  },
];

describe.each(KINDS)("a new $name rule version dated back", ({ make, open }) => {
  it("is refused when it would reach a month whose payroll is approved, and changes nothing", async () => {
    const { t, admin } = await company();
    const before = await open(t.org.id);
    await expect(make(admin, BACK)).rejects.toThrow(/2026-06.*(approved|locked)/i);
    expect(await open(t.org.id)).toBe(before);
  }, 120_000);

  it("is accepted from the day after that month", async () => {
    const { admin } = await company();
    await expect(make(admin, AFTER)).resolves.toBeTruthy();
  }, 120_000);

  it("is accepted where the month is still open", async () => {
    const { admin } = await company("OPEN");
    await expect(make(admin, BACK)).resolves.toBeTruthy();
  }, 120_000);
});

describe("a company's first version of a rule", () => {
  it("is let through even when dated back, because there is no earlier figure on file for it to contradict", async () => {
    const t = await isolatedOrg();
    await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-06", year: 2026, month: 6, startDate: d("2026-06-01"), endDate: d("2026-06-30"), status: "APPROVED" } });
    await expect(createPensionRule(t.ctx("COMPANY_ADMIN"), { version: `T-${uid()}`, employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: BACK })).resolves.toBeTruthy();
  }, 120_000);
});

describe("a new minimum wage version dated back", () => {
  it("is refused when it would reach a month whose payroll is approved, and accepted from the day after", async () => {
    const t = await isolatedOrg();
    const officer = t.ctx("PAYROLL_ADMIN");
    const founder = t.ctx("COMPANY_ADMIN");
    for (const c of [founder, officer]) await db.user.create({ data: { id: c.userId, organizationId: t.org.id, email: c.email, name: c.name, role: c.role, passwordHash: "x" } });
    await enableBureau(founder);
    const wage = (version: string, effectiveFrom: string) => createMinimumWageRule(officer, { version, effectiveFrom, jurisdiction: "Federal Republic of Nigeria", monthlyAmount: "12345", stateAmounts: [], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "" });
    await wage("T-1", "2025-01-01");
    await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-06", year: 2026, month: 6, startDate: d("2026-06-01"), endDate: d("2026-06-30"), status: "LOCKED" } });
    await expect(wage("T-2", BACK)).rejects.toThrow(/2026-06.*(approved|locked)/i);
    expect(await db.minimumWageRule.count({ where: { organizationId: t.org.id } })).toBe(1);
    await expect(wage("T-2", AFTER)).resolves.toBeTruthy();
  }, 120_000);
});

describe("a rule the bureau publishes dated back", () => {
  it("is not installed for a client whose payroll for one of those months is approved, and says which month", async () => {
    const t = await isolatedOrg();
    const staff = { founder: t.ctx("COMPANY_ADMIN"), officer: t.ctx("PAYROLL_ADMIN"), reviewer: t.ctx("FINANCE"), hr: t.ctx("HR_ADMIN") };
    for (const c of Object.values(staff)) await db.user.create({ data: { id: c.userId, organizationId: t.org.id, email: c.email, name: c.name, role: c.role, passwordHash: "x" } });
    await enableBureau(staff.founder);
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
    const { client } = await onboardClient(staff.founder, { name: `Backdate ${uid()}`, code: `BD${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);
    await db.payrollPeriod.create({ data: { organizationId: client.id, name: "2026-06", year: 2026, month: 6, startDate: d("2026-06-01"), endDate: d("2026-06-30"), status: "APPROVED" } });

    const rule = await createPensionRule(staff.founder, { version: `T-${uid()}`, employeeRate: 8, employerRate: 11, pensionableCodes: ["BASIC", "HOUSING", "TRANSPORT"], effectiveFrom: BACK });
    const release = await proposeRelease(staff.officer, { kind: "PENSION", ruleId: rule.id, summary: "Invented change for a test", jurisdiction: "Test jurisdiction", category: "All employees", source: "Invented source for a test" } as never);
    await verifyRelease(staff.hr, release.id, "Checked for the test");
    await verifyRelease(staff.reviewer, release.id, "Agrees, for the test");
    const results = await publishRelease(staff.officer, release.id);

    const mine = results.find((r) => r.clientId === client.id);
    expect(mine?.outcome).toBe("FAILED");
    expect(mine?.message).toMatch(/2026-06.*(approved|locked)/i);
    expect(await db.pensionRule.count({ where: { organizationId: client.id, version: rule.version } })).toBe(0);
  }, 300_000);
});
