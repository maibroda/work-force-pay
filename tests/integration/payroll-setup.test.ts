import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { d } from "@/lib/dates";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { copyStatutoryRules, createPayrollRule, employerCostRuleFor, payrollRuleFor, pensionRuleFor, taxRuleFor } from "@/server/services/statutory";
import { payrollSetupStatus, setupDateFor } from "@/server/services/payroll-setup";
import { isolatedOrg, uid } from "../helpers";

/**
 * PAYROLL SETUP READINESS (Phase A, docs/plans/payroll-setup-phase-a.md). Every test runs in its OWN company, in the invented year 2087. Invented data only.
 * A company with no rule books must be told, in ONE message, which of the four it lacks and where to add each; the pay figures themselves are unchanged.
 */
const Y = 2087;

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `setup.${role.toLowerCase()}.${tag}@setup.test`.toLowerCase(), name: `Setup ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** A company with its own payroll officer; `rules` gives it a copy of the four rule books the seeded demo company has (from 2020-01-01). */
async function company(rules: boolean) {
  const t = await isolatedOrg();
  const tag = uid();
  if (rules) {
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  }
  return { t, orgId: t.org.id, payroll: await actor(t.org.id, "PAYROLL_ADMIN", tag), admin: await actor(t.org.id, "COMPANY_ADMIN", tag), employee: await actor(t.org.id, "EMPLOYEE", tag) };
}

const JULY_END = d(`${Y}-07-31`);
const lookups = (orgId: string) => ({
  TAX: () => taxRuleFor(db, orgId, JULY_END),
  PENSION: () => pensionRuleFor(db, orgId, JULY_END),
  PAYROLL: () => payrollRuleFor(db, orgId, JULY_END),
  EMPLOYER_COST: () => employerCostRuleFor(db, orgId, JULY_END),
});
const found = async (orgId: string) => Object.fromEntries(await Promise.all(Object.entries(lookups(orgId)).map(async ([k, f]) => [k, await f().then(() => true, () => false)])));

describe("a company with no rule books", () => {
  it("is told every missing rule book in one message, with where to add each, and no payroll is started", async () => {
    const { orgId, payroll } = await company(false);
    const p = await createPeriod(payroll, Y, 7);
    const err = await runPayroll(payroll, p.id).then(() => null, (e: Error) => e);
    expect(err).not.toBeNull();
    expect(err!.message).toMatch(/^Payroll for .* cannot start: 4 of the 4 rule books it needs are not in place on 31 Jul 2087/);
    for (const where of ["Settings, Statutory rules", "Settings, Payroll rules", "Settings, Employer cost rules"]) expect(err!.message).toContain(where);
    for (const name of ["PAYE tax rule", "Pension rule", "Payroll rule", "Employer cost rule"]) expect(err!.message).toContain(name);
    expect(await db.payrollRun.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("names only the ones that are missing", async () => {
    const { orgId, payroll } = await company(true);
    await db.payrollRule.deleteMany({ where: { organizationId: orgId } });
    const p = await createPeriod(payroll, Y, 7);
    const err = await runPayroll(payroll, p.id).then(() => null, (e: Error) => e);
    expect(err!.message).toMatch(/1 of the 4 rule books it needs is not in place/);
    expect(err!.message).toMatch(/Payroll rule: none has been set up/);
    expect(err!.message).not.toMatch(/Employer cost rule|PAYE tax rule|Pension rule/);
  });

  it("starts the payroll once all four are in place (no employees: an empty run)", async () => {
    const { orgId, payroll } = await company(true);
    const p = await createPeriod(payroll, Y, 7);
    const run = await runPayroll(payroll, p.id);
    expect(run).toBeTruthy();
    expect(await db.payrollRun.count({ where: { organizationId: orgId } })).toBe(1);
  });
});

describe("a rule book that exists but does not cover the date", () => {
  it("a payroll rule that starts after the period is refused, saying when it starts", async () => {
    const { orgId, payroll } = await company(true);
    await db.payrollRule.updateMany({ where: { organizationId: orgId }, data: { effectiveFrom: d(`${Y + 3}-01-01`) } });
    const p = await createPeriod(payroll, Y, 7);
    const err = await runPayroll(payroll, p.id).then(() => null, (e: Error) => e);
    expect(err!.message).toMatch(/Payroll rule: no version covers 31 Jul 2087; the next one starts on 01 Jan 2090/);
  });

  it("an employer cost rule that ended before the period is refused, saying when it ended", async () => {
    const { orgId, payroll } = await company(true);
    await db.employerCostRule.updateMany({ where: { organizationId: orgId }, data: { effectiveTo: d(`${Y}-03-31`) } });
    const p = await createPeriod(payroll, Y, 7);
    const err = await runPayroll(payroll, p.id).then(() => null, (e: Error) => e);
    expect(err!.message).toMatch(/Employer cost rule: the last version ended on 31 Mar 2087/);
  });

  it("a PAYE rule that is switched off counts as missing, as the payroll's own lookup treats it", async () => {
    const { orgId, payroll } = await company(true);
    await db.taxRule.updateMany({ where: { organizationId: orgId }, data: { active: false } });
    const p = await createPeriod(payroll, Y, 7);
    const err = await runPayroll(payroll, p.id).then(() => null, (e: Error) => e);
    expect(err!.message).toMatch(/PAYE tax rule: every version is switched off/);
  });
});

describe("the readiness check agrees with the payroll's own lookups", () => {
  it("says OK exactly when the lookup finds a rule, in each situation", async () => {
    const cases: Array<[string, (orgId: string) => Promise<unknown>]> = [
      ["nothing set up", async () => undefined],
      ["all in place", async () => undefined],
      ["payroll starts later", (o) => db.payrollRule.updateMany({ where: { organizationId: o }, data: { effectiveFrom: d(`${Y + 3}-01-01`) } })],
      ["pension ended", (o) => db.pensionRule.updateMany({ where: { organizationId: o }, data: { effectiveTo: d(`${Y}-03-31`) } })],
      ["tax switched off", (o) => db.taxRule.updateMany({ where: { organizationId: o }, data: { active: false } })],
      ["employer cost ends on the last day", (o) => db.employerCostRule.updateMany({ where: { organizationId: o }, data: { effectiveTo: JULY_END } })],
      ["employer cost ends the day before", (o) => db.employerCostRule.updateMany({ where: { organizationId: o }, data: { effectiveTo: d(`${Y}-07-30`) } })],
    ];
    for (const [name, change] of cases) {
      const { orgId, payroll } = await company(name !== "nothing set up");
      await change(orgId);
      const status = await payrollSetupStatus(payroll, JULY_END);
      const real = await found(orgId);
      expect(Object.fromEntries(status.items.map((i) => [i.kind, i.state === "OK"])), name).toEqual(real);
      expect(status.ready, name).toBe(Object.values(real).every(Boolean));
    }
  });
});

describe("who can see it, and whose rules it reads", () => {
  it("one company's rule books never make another company look ready", async () => {
    const a = await company(false);
    const b = await company(true);
    expect((await payrollSetupStatus(a.payroll, JULY_END)).ready).toBe(false);
    expect((await payrollSetupStatus(b.payroll, JULY_END)).ready).toBe(true);
    expect((await payrollSetupStatus(a.payroll, JULY_END)).items.every((i) => i.state === "MISSING")).toBe(true);
  });

  it("is for people who can see payroll: an employee is refused", async () => {
    const { employee, payroll } = await company(true);
    await expect(payrollSetupStatus(employee, JULY_END)).rejects.toThrow();
    await expect(payrollSetupStatus(payroll, JULY_END)).resolves.toBeTruthy();
  });

  it("reads and writes nothing: no rule book or audit entry changes", async () => {
    const { orgId, payroll } = await company(true);
    const count = async () => [await db.taxRule.count({ where: { organizationId: orgId } }), await db.pensionRule.count({ where: { organizationId: orgId } }), await db.payrollRule.count({ where: { organizationId: orgId } }), await db.employerCostRule.count({ where: { organizationId: orgId } }), await db.auditLog.count({ where: { organizationId: orgId } })];
    const before = await count();
    await payrollSetupStatus(payroll, JULY_END);
    expect(await count()).toEqual(before);
  });
});

describe("adding the missing payroll rule", () => {
  const rule = (effectiveFrom: string) => ({ version: "1.0", prorationBasis: "CALENDAR_DAYS" as const, defaultOperativeSharePct: 60, standardHoursPerDay: 8, overtimeMultiplier: 1.5, maxOvertimeHoursPerMonth: 40, maxDeductionPctOfGross: 33.33, backOfficeChargePct: 10, effectiveFrom });

  it("the date the pages judge is the start and end of the first period that can still be run", async () => {
    const { payroll } = await company(true);
    await createPeriod(payroll, Y, 9);
    await createPeriod(payroll, Y, 8);
    const w = await setupDateFor(payroll);
    expect(w.periodName).toMatch(/2087/);
    expect(w.start.toISOString().slice(0, 10)).toBe(`${Y}-08-01`);
    expect(w.date.toISOString().slice(0, 10)).toBe(`${Y}-08-31`);
  });

  it("saved through the ordinary audited action by someone with the settings permission, it makes the company ready and the payroll starts", async () => {
    const { orgId, payroll, admin } = await company(true);
    await db.payrollRule.deleteMany({ where: { organizationId: orgId } });
    const p = await createPeriod(payroll, Y, 7);
    expect((await payrollSetupStatus(payroll, JULY_END)).ready).toBe(false);
    await createPayrollRule(admin, rule(`${Y}-07-01`));
    expect((await payrollSetupStatus(payroll, JULY_END)).ready).toBe(true);
    expect(await runPayroll(payroll, p.id)).toBeTruthy();
    expect(await db.auditLog.count({ where: { organizationId: orgId, action: "PAYROLL_RULE_CHANGE" } })).toBe(1);
  });

  it("a payroll officer cannot save it: only the settings permission can", async () => {
    const { orgId, payroll } = await company(true);
    await db.payrollRule.deleteMany({ where: { organizationId: orgId } });
    await expect(createPayrollRule(payroll, rule(`${Y}-07-01`))).rejects.toThrow();
    expect(await db.payrollRule.count({ where: { organizationId: orgId } })).toBe(0);
  });
});
