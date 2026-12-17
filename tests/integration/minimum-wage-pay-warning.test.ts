import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { num } from "@/lib/money";
import { payableSegments } from "@/lib/payroll/time-entry";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { createEmployee } from "@/server/services/employees";
import { createPeriod, createSupplementaryRun, overrideIssue, reviewRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { copyStatutoryRules } from "@/server/services/statutory";
import { createStructure } from "@/server/services/structures";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * The pay-run warning for pay below the statutory minimum wage (docs/plans/minimum-wage-pay-warning.md; the founder's four answers of 2026-12-17).
 * It WARNS and nothing else: pay is never changed or blocked. Everything runs in the test's OWN company in an invented year (the seeded demo company is shared by every file).
 * The figures are invented test figures, not the law: national 70,000 a month; the structure splits the pay 10/14/15/5/15/20/2.5/5/13.5 (Basic is 10% of the gross).
 * A site's agreed rate is paid out at 50%, so an agreed rate of 160,000 is a monthly pay of 80,000.
 */
const Y = 2087;
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const wat = (s: string) => new Date(`${s}:00+01:00`);

async function actor(orgId: string, role: Ctx["role"], tag: string, n = 1): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `mw.${role.toLowerCase()}${n}.${tag}@mw.test`.toLowerCase(), name: `Mw ${role} ${n}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

type RuleOpts = { national?: string; states?: Array<[string, string]>; counted?: string[]; categories?: string[]; note?: string; version?: string };

async function world(opts: { rule?: RuleOpts | null; applies?: boolean; month?: number } = {}) {
  const month = opts.month ?? 3;
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const org = t.org.id;
  const hr = await actor(org, "HR_ADMIN", tag);
  const payroll = await actor(org, "PAYROLL_ADMIN", tag);
  const reviewer = await actor(org, "FINANCE", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: org, name: `Mw PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `MW-${tag}`, name: `Mw structure ${tag}`, effectiveFrom: `${Y}-01-01`, activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  if (opts.applies === false) await db.organization.update({ where: { id: org }, data: { minimumWageApplies: false } });
  const ruleOpts = opts.rule === undefined ? {} : opts.rule;
  if (ruleOpts !== null)
    await db.minimumWageRule.create({
      data: {
        organizationId: org, version: ruleOpts.version ?? `MW-${tag}`, monthlyAmount: ruleOpts.national ?? "70000", effectiveFrom: day(`${Y}-01-01`), countedComponents: ruleOpts.counted ?? [], componentsConfirmed: true,
        categories: ruleOpts.categories ?? [], exemptionsNote: ruleOpts.note ?? "", createdBy: "Test",
        stateAmounts: { create: (ruleOpts.states ?? []).map(([state, monthlyAmount]) => ({ state, monthlyAmount })) },
      },
    });
  const cat = (code: string) => db.employeeCategory.findFirstOrThrow({ where: { organizationId: org, code } });
  let n = 0;
  /** A site in a state, paying `pay` a month to a guard (the agreed rate is twice that and the person gets half). */
  const site = async (state: string | null, pay: number) => {
    n += 1;
    const client = await db.client.create({ data: { organizationId: org, code: `MC${tag}${n}`, name: `Mw Client ${tag}${n}` } });
    const contract = await db.contract.create({ data: { organizationId: org, clientId: client.id, contractNumber: `MK${tag}${n}`, name: `Mw guarding ${tag}${n}`, startDate: day(`${Y}-01-01`) } });
    const beat = await db.beat.create({ data: { organizationId: org, clientId: client.id, contractId: contract.id, code: `MB${tag}${n}`, name: `Mw site ${state ?? "none"} ${tag}${n}`, state } });
    await db.contractRate.create({ data: { organizationId: org, contractId: contract.id, categoryId: (await cat("GUARD")).id, salaryStructureId: structure.id, agreedRate: String(pay * 2), operativeSharePct: "50", effectiveFrom: day(`${Y}-01-01`) } });
    return { clientId: client.id, contractId: contract.id, beatId: beat.id, name: beat.name };
  };
  const person = async (label: string, over: { category?: string; employmentDate?: string } = {}) => {
    n += 1;
    return createEmployee(hr, {
      firstName: "Mw", lastName: `${label}${tag}`, employmentDate: over.employmentDate ?? `${Y - 1}-06-01`, categoryId: (await cat(over.category ?? "GUARD")).id, stateOfResidence: "Lagos", taxId: `TIN${tag}${n}1234`,
      pfa: pfa.name, pensionPin: `PEN${tag}${n}98`, bankName: "GTBank", accountNumber: `73${String(Date.now()).slice(-7)}${n}`, accountName: `MW ${label} ${tag}`,
    });
  };
  /** Present every day from `from` to `to` (day of the month) at a site. */
  const work = async (employeeId: string, s: { clientId: string; contractId: string; beatId: string }, from = 1, to = 31, categoryCode = "GUARD") => {
    const categoryId = (await cat(categoryCode)).id;
    const rows = [];
    for (let d = from; d <= to; d += 1) rows.push({ organizationId: org, date: day(`${Y}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`), employeeId, clientId: s.clientId, contractId: s.contractId, beatId: s.beatId, categoryId, attendanceStatus: "PRESENT" as const, hoursWorked: 12, recordedBy: "Test" });
    await db.workRegister.createMany({ data: rows });
  };
  /** A person with a monthly pay rate of their own and no site (office staff). */
  const office = async (label: string, pay: number) => {
    const e = await person(label, { category: "OFF" });
    await db.employeePayRate.create({ data: { organizationId: org, employeeId: e.id, monthlyGross: String(pay), structureCode: structure.code, reason: "Test", approvedBy: "Test", effectiveFrom: day(`${Y}-01-01`) } });
    return e;
  };
  const calc = async () => {
    const period = (await db.payrollPeriod.findFirst({ where: { organizationId: org, year: Y, month } })) ?? (await createPeriod(payroll, Y, month));
    return runPayroll(payroll, period.id);
  };
  const warnings = (runId: string, employeeId?: string) => db.payrollValidationIssue.findMany({ where: { runId, code: "BELOW_MINIMUM_WAGE", ...(employeeId ? { employeeId } : {}) } });
  const record = (runId: string, employeeId: string) => db.payrollRecord.findFirstOrThrow({ where: { runId, employeeId } });
  return { t, org, tag, hr, payroll, reviewer, structure, site, person, work, office, calc, warnings, record };
}

describe("a person paid below the floor is warned about, and the pay is untouched", () => {
  it("warns once, with the pay, the floor, the shortfall and the rule version, and the payroll still calculates; a person at the floor and one above get nothing", async () => {
    const w = await world();
    const low = await w.person("Low");
    const equal = await w.person("Equal");
    const high = await w.person("High");
    await w.work(low.id, await w.site("Kano", 60_000));
    await w.work(equal.id, await w.site("Kano", 70_000));
    await w.work(high.id, await w.site("Kano", 90_000));
    const run = await w.calc();
    const found = await w.warnings(run.id, low.id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "WARNING", category: "SALARY", requiresExplanation: false, resolved: false, overridden: false });
    for (const shown of ["60,000.00", "70,000.00", "10,000.00", `MW-${w.tag}`]) expect(found[0].message, shown).toContain(shown);
    expect(await w.warnings(run.id, equal.id)).toHaveLength(0);
    expect(await w.warnings(run.id, high.id)).toHaveLength(0);
    expect(await db.payrollValidationIssue.count({ where: { runId: run.id, employeeId: low.id, severity: "CRITICAL" } })).toBe(0);
    expect(num((await w.record(run.id, low.id)).earnedGross)).toBeCloseTo(60_000, 1);
  }, 240_000);

  it("changes no pay: the pay records are identical with the check on and off", async () => {
    const w = await world();
    for (const [label, pay] of [["A", 50_000], ["B", 65_000], ["C", 70_000], ["D", 120_000]] as const) await w.work((await w.person(label)).id, await w.site("Kano", pay));
    const fields = (rows: Awaited<ReturnType<typeof db.payrollRecord.findMany>>) =>
      rows.map((r) => [r.employeeId, String(r.earnedGross), String(r.totalEarnings), String(r.totalDeductions), String(r.netPay), String(r.paye), String(r.employeePension)]).sort();
    const on = await w.calc();
    expect(await w.warnings(on.id)).toHaveLength(2);
    const before = fields(await db.payrollRecord.findMany({ where: { runId: on.id } }));
    await db.organization.update({ where: { id: w.org }, data: { minimumWageApplies: false } });
    const off = await w.calc();
    expect(await w.warnings(off.id)).toHaveLength(0);
    expect(fields(await db.payrollRecord.findMany({ where: { runId: off.id } }))).toEqual(before);
  }, 300_000);

  it("a recalculation replaces the warning (no duplicate)", async () => {
    const w = await world();
    const low = await w.person("Low");
    await w.work(low.id, await w.site("Kano", 60_000));
    const first = await w.calc();
    expect(await w.warnings(first.id, low.id)).toHaveLength(1);
    const again = await w.calc();
    expect(await w.warnings(again.id, low.id)).toHaveLength(1);
    expect(await db.payrollValidationIssue.count({ where: { organizationId: w.org, code: "BELOW_MINIMUM_WAGE", employeeId: low.id } })).toBe(1);
  }, 300_000);
});

describe("which floor applies", () => {
  it("a state amount applies to a site in that state and the message names the state and the site; a site in another state keeps the national floor", async () => {
    const w = await world({ rule: { states: [["Lagos", "85000"]] } });
    const inLagos = await w.person("Lagos");
    const inKano = await w.person("Kano");
    const lagosSite = await w.site("Lagos", 80_000);
    await w.work(inLagos.id, lagosSite);
    await w.work(inKano.id, await w.site("Kano", 80_000));
    const run = await w.calc();
    const f = await w.warnings(run.id, inLagos.id);
    expect(f).toHaveLength(1);
    for (const shown of ["85,000.00", "Lagos", lagosSite.name, "5,000.00"]) expect(f[0].message, shown).toContain(shown);
    expect(await w.warnings(run.id, inKano.id)).toHaveLength(0);
  }, 300_000);

  it("a person paid at sites in two states is judged by the higher floor (the founder's answer 2)", async () => {
    const w = await world({ rule: { states: [["Lagos", "85000"], ["Rivers", "90000"]] } });
    const e = await w.person("Two");
    const lagos = await w.site("Lagos", 88_000); // the site with most days: the pay judged is 88,000
    const rivers = await w.site("Rivers", 95_000);
    await w.work(e.id, lagos, 1, 20);
    await w.work(e.id, rivers, 21, 31);
    const run = await w.calc();
    const f = await w.warnings(run.id, e.id);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain("90,000.00");
    expect(f[0].message).toContain(rivers.name);
    expect(f[0].message).toContain("2,000.00");
  }, 300_000);

  it("a category the rule does not cover is skipped; office staff with no site get the national floor", async () => {
    const w = await world({ rule: { categories: ["OFF"] } });
    const guard = await w.person("Guard");
    await w.work(guard.id, await w.site("Kano", 60_000));
    const clerk = await w.office("Clerk", 60_000);
    const run = await w.calc();
    expect(await w.warnings(run.id, guard.id)).toHaveLength(0);
    const f = await w.warnings(run.id, clerk.id);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain("70,000.00");
  }, 300_000);
});

describe("what is compared", () => {
  it("the full-month rate, not what a part month earned: a joiner on an adequate rate gets nothing, a joiner on a low rate does", async () => {
    const w = await world();
    const fine = await w.person("Fine", { employmentDate: `${Y}-03-20` });
    const low = await w.person("Low", { employmentDate: `${Y}-03-20` });
    await w.work(fine.id, await w.site("Kano", 80_000), 20, 31);
    await w.work(low.id, await w.site("Kano", 60_000), 20, 31);
    const run = await w.calc();
    expect(num((await w.record(run.id, fine.id)).earnedGross)).toBeLessThan(70_000); // paid for part of the month: earned pay is below the floor
    expect(await w.warnings(run.id, fine.id)).toHaveLength(0);
    expect(await w.warnings(run.id, low.id)).toHaveLength(1);
    expect((await w.warnings(run.id, low.id))[0].message).toContain("60,000.00");
  }, 300_000);

  it("only the listed components count, from the full-month components, and a salary override is respected", async () => {
    // Basic is 10% of the gross: 100,000 a month gives a Basic of 10,000, far below 70,000
    const w = await world({ rule: { counted: ["BASIC"] } });
    const plain = await w.person("Plain");
    const overridden = await w.person("Override");
    await w.work(plain.id, await w.site("Kano", 100_000));
    await w.work(overridden.id, await w.site("Kano", 100_000));
    await db.employeeSalaryOverride.create({ data: { organizationId: w.org, employeeId: overridden.id, componentCode: "BASIC", calcType: "FIXED_AMOUNT", fixedAmount: "75000", reason: "Test override", effectiveFrom: day(`${Y}-01-01`), approvedBy: "Test" } });
    const run = await w.calc();
    const f = await w.warnings(run.id, plain.id);
    expect(f).toHaveLength(1);
    for (const shown of ["10,000.00", "60,000.00"]) expect(f[0].message, shown).toContain(shown);
    expect(await w.warnings(run.id, overridden.id)).toHaveLength(0); // Basic is 75,000 for this person
  }, 300_000);

  it("a person paid only by the hour is left out (the hourly minimum-pay warning covers them)", async () => {
    const w = await world();
    const e = await w.person("Hourly");
    const s = await w.site("Kano", 60_000);
    await db.hourlyRate.create({ data: { organizationId: w.org, scope: "CATEGORY", categoryId: (await db.employeeCategory.findFirstOrThrow({ where: { organizationId: w.org, code: "GUARD" } })).id, weekdayRate: "1000", weekendRate: "1500", holidayRate: "2000", effectiveFrom: day(`${Y - 1}-01-01`), reason: "test", status: "APPROVED", proposedBy: "t", proposedByUserId: "t", decidedBy: "t2", decidedByUserId: "t2" } });
    await db.employeeCompensationType.create({ data: { organizationId: w.org, employeeId: e.id, type: "HOURLY", effectiveFrom: day(`${Y - 1}-01-01`), reason: "test", status: "APPROVED", proposedBy: "t", proposedByUserId: "t", decidedBy: "t", decidedByUserId: "t2" } });
    const cin = wat(`${Y}-03-05T08:00`);
    const cout = wat(`${Y}-03-05T12:00`);
    const en = await db.timeEntry.create({ data: { organizationId: w.org, employeeId: e.id, clientId: s.clientId, contractId: s.contractId, beatId: s.beatId, clockIn: cin, clockOut: cout, status: "APPROVED", capturedBy: "cap", capturedByUserId: "cap-user", decidedBy: "dec", decidedByUserId: "dec-user", decidedAt: new Date(), placeState: "Kano", calendarConfirmed: true, payableMinutes: 240 } });
    await db.timeEntrySegment.createMany({ data: payableSegments(cin, cout, [], new Set()).map((x) => ({ organizationId: w.org, entryId: en.id, date: day(x.date), dayClass: x.dayClass, minutes: x.minutes })) });
    const run = await w.calc();
    expect(num((await w.record(run.id, e.id)).earnedGross)).toBeGreaterThan(0);
    expect(await w.warnings(run.id, e.id)).toHaveLength(0);
  }, 300_000);
});

describe("when it does not run", () => {
  it("is silent for a company that has switched the requirement off, and for a company with no rule in force", async () => {
    const off = await world({ applies: false });
    await off.work((await off.person("Low")).id, await off.site("Kano", 60_000));
    expect(await off.warnings((await off.calc()).id)).toHaveLength(0);
    const none = await world({ rule: null });
    await none.work((await none.person("Low")).id, await none.site("Kano", 60_000));
    expect(await none.warnings((await none.calc()).id)).toHaveLength(0);
  }, 300_000);

  it("is not run on a supplementary payroll", async () => {
    const w = await world();
    const low = await w.person("Low");
    await w.work(low.id, await w.site("Kano", 60_000));
    const run = await w.calc();
    expect(await w.warnings(run.id, low.id)).toHaveLength(1);
    await db.payrollPeriod.update({ where: { id: run.periodId }, data: { status: "LOCKED" } });
    await db.otherEarning.create({ data: { organizationId: w.org, employeeId: low.id, periodId: run.periodId, name: "Late bonus", amount: "10000", reason: "Invented bonus", status: "APPROVED", approvedBy: "Someone" } });
    const supp = await createSupplementaryRun(w.payroll, run.periodId, "Test correction");
    expect(await w.warnings(supp.id)).toHaveLength(0);
  }, 300_000);

  it("never uses another company's rule: a company with no rule gets no warning although another company's rule would warn", async () => {
    const a = await world();
    const b = await world({ rule: null });
    await a.work((await a.person("Low")).id, await a.site("Kano", 60_000));
    await b.work((await b.person("Low")).id, await b.site("Kano", 60_000));
    const runA = await a.calc();
    const runB = await b.calc();
    expect(await a.warnings(runA.id)).toHaveLength(1);
    expect(await b.warnings(runB.id)).toHaveLength(0);
    expect(await db.payrollValidationIssue.count({ where: { organizationId: b.org, code: "BELOW_MINIMUM_WAGE" } })).toBe(0);
    // and nothing found in company A names company B's people
    expect((await a.warnings(runA.id)).every((x) => x.organizationId === a.org)).toBe(true);
  }, 400_000);
});

describe("the sentence", () => {
  it("says the figure has not been verified for a company the gate does not stop (the founder's answer 4), shows the rule's exemptions note, and is still only a warning", async () => {
    const w = await world({ rule: { note: "Apprentices are exempt per the adviser's letter." } });
    const low = await w.person("Low");
    await w.work(low.id, await w.site("Kano", 60_000));
    const run = await w.calc();
    const [f] = await w.warnings(run.id, low.id);
    expect(f.message).toMatch(/This figure has not been verified\./);
    expect(f.message).toContain("Apprentices are exempt per the adviser's letter.");
    expect(f.message).toMatch(/warning only/i);
  }, 300_000);
});

describe("how the warning behaves in the review of the payroll (existing rules, unchanged)", () => {
  async function reviewWorld() {
    const w = await world();
    const low = await w.person("Low");
    await w.work(low.id, await w.site("Kano", 60_000));
    const run = await w.calc();
    await explainVariances(w.payroll, run.id);
    // the reconciliation sign-off is not needed in a company that has not switched payroll controls on
    return { w, low, run };
  }

  it("does not stop a payroll being submitted", async () => {
    const { w, run } = await reviewWorld();
    await submitForApproval(w.payroll, run.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).not.toBe("CALCULATED");
  }, 300_000);

  it("needs a written note for a review that passes with the warning open, and not once another person has overridden it with a reason, which is audited", async () => {
    const { w, low, run } = await reviewWorld();
    await expect(reviewRun(w.reviewer, run.id)).rejects.toThrow(/note|comment/i);
    const [issue] = await w.warnings(run.id, low.id);
    await expect(overrideIssue(w.reviewer, issue.id, "short")).rejects.toThrow(/10 characters/);
    await expect(overrideIssue(w.payroll, issue.id, "Reviewed and accepted by the adviser")).rejects.toThrow(/permission/i); // the preparer's role cannot override at all
    await overrideIssue(w.reviewer, issue.id, "Part-time apprentice, exempt per the adviser's letter");
    const audit = await db.auditLog.findFirst({ where: { organizationId: w.org, action: "VALIDATION_OVERRIDE", entityId: issue.id } });
    expect(audit).not.toBeNull();
    // other findings of the company's own (no site deployment was set up here) stay open, so the review still needs its note, but the overridden warning is no longer among the open findings
    await reviewRun(w.reviewer, run.id, { comments: "Checked; the apprentice is exempt." });
    const [rec] = await db.payrollReviewRecord.findMany({ where: { runId: run.id } });
    expect(JSON.stringify(rec.findings)).not.toContain("BELOW_MINIMUM_WAGE");
  }, 300_000);

  it("a review with a note passes with the warning open, and the review record names it", async () => {
    const { w, run } = await reviewWorld();
    await reviewRun(w.reviewer, run.id, { comments: "Checked; the figure is awaiting the adviser's letter." });
    const [rec] = await db.payrollReviewRecord.findMany({ where: { runId: run.id } });
    expect(JSON.stringify(rec.findings)).toContain("BELOW_MINIMUM_WAGE");
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("REVIEWED");
  }, 300_000);
});

describe("nothing else changes", () => {
  it("no payroll the seed already holds carries the warning (the seeded runs are all above the floor)", async () => {
    expect(await db.payrollValidationIssue.count({ where: { code: "BELOW_MINIMUM_WAGE", organization: { name: { not: { startsWith: "Test org" } } } } })).toBe(0);
  });
});
