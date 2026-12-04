import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d, eachDay, iso } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import type { Ctx } from "@/lib/auth/context";
import { koboFromNaira, pctToRate } from "@/lib/money-exact";
import { isUnprofitable } from "@/lib/profitability";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { approveRun, createPeriod, lockRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { contractProfitability } from "@/server/services/reports";
import { defaultTrendRange, profitabilityTrend } from "@/server/services/profitability-trend";
import { copyStatutoryRules } from "@/server/services/statutory";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * PROFITABILITY BY MONTH, SITE AND TREND (G6 of the core workflow audit, docs/plans/core-workflow-audit.md).
 * A read-only view over payrolls that are LOCKED or PAID (the same rule invoices, bank files and the ledger use). It must give, for a run of months, exactly the figures the
 * per-payroll Contract profitability page gives, added up; it must leave out a payroll that is not locked; and it must never show another company's figures.
 *
 * Built in a company of its own (see the note in core-workflow-chain.test.ts: the shared demo company is touched by every other test file). Three invented employees:
 * two on contract A (45% operative share, two sites: it makes money) and one on contract B (100% operative share: after employer pension, the other employer costs and back office it loses money; a 70% share was tried first and also lost money with the seeded rules).
 * Months March and April 2085 are locked; May 2085 is calculated but NOT locked.
 */
const YEAR = 2085;

type World = Awaited<ReturnType<typeof build>>;

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `trend.${role.toLowerCase()}.${tag}@trend.test`.toLowerCase(), name: `Trend ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function build() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await actor(t.org.id, "HR_ADMIN", tag);
  const ops = await actor(t.org.id, "OPERATIONS", tag);
  const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
  const fin = await actor(t.org.id, "FINANCE", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Trend PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `TR-${tag}`,
    name: `Trend structure ${tag}`,
    effectiveFrom: `${YEAR}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Trend Client ${tag}` });
  const mkContract = async (label: string, share: number) => {
    const c = await createContract(admin, { clientId: client.id, name: `Trend ${label} ${tag}`, startDate: `${YEAR}-01-01`, defaultStructureId: structure.id, operativeSharePct: share });
    await addContractRate(admin, { contractId: c.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${YEAR}-01-01` });
    return c;
  };
  const contractA = await mkContract("A", 45);
  const contractB = await mkContract("B", 100);
  const beatA1 = await createBeat(admin, { contractId: contractA.id, name: `A1 ${tag}`, approvedStrength: 1 });
  const beatA2 = await createBeat(admin, { contractId: contractA.id, name: `A2 ${tag}`, approvedStrength: 1 });
  const beatB1 = await createBeat(admin, { contractId: contractB.id, name: `B1 ${tag}`, approvedStrength: 1 });
  let n = 0;
  const staff = async (label: string, beatId: string) => {
    n += 1;
    const e = await createEmployee(hr, {
      firstName: "Trend",
      lastName: `${label}${tag}`,
      employmentDate: `${YEAR - 1}-06-01`,
      categoryId: t.guardId,
      stateOfResidence: "Lagos",
      taxId: `TIN${tag}${n}0000`,
      pfa: pfa.name,
      pensionPin: `PEN${tag}${n}000`,
      bankName: "GTBank",
      accountNumber: `${60 + n}${String(Date.now()).slice(-8)}`, // a different start for each person, so no duplicate-account finding
      accountName: `TREND ${label} ${tag}`,
    });
    await deployEmployee(ops, { employeeId: e.id, beatId, startDate: `${YEAR}-03-01` });
    return { id: e.id, beatId };
  };
  const people = [await staff("One", beatA1.id), await staff("Two", beatA2.id), await staff("Three", beatB1.id)];
  return { t, admin, ops, payroll, fin, tag, contractA, contractB, beatA1, beatA2, beatB1, people };
}

/** Attendance for every day of the month for everyone, then a payroll: calculated only, or all the way to locked. */
async function month(w: World, m: number, lock: boolean) {
  const last = new Date(Date.UTC(YEAR, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  for (const p of w.people)
    await recordAttendance(w.ops, eachDay(d(`${YEAR}-${mm}-01`), d(`${YEAR}-${mm}-${last}`)).map((dt) => ({ employeeId: p.id, beatId: p.beatId, date: iso(dt), status: "PRESENT" as const, shift: "DAY" as const })));
  const period = await createPeriod(w.payroll, YEAR, m);
  const run = await runPayroll(w.payroll, period.id);
  if (lock) {
    await explainVariances(w.payroll, run.id);
    await submitForApproval(w.payroll, run.id);
    await approveRun(w.fin, run.id);
    await lockRun(w.fin, run.id);
  }
  return run;
}

let w: World;
let marchRun: { id: string };
let aprilRun: { id: string };
let mayRun: { id: string };

beforeAll(async () => {
  w = await build();
  marchRun = await month(w, 3, true);
  aprilRun = await month(w, 4, true);
  mayRun = await month(w, 5, false);
}, 600_000);

const k = (n: number) => koboFromNaira(n);

describe("profitability by month: the same figures as the per-payroll page, added up", () => {
  it("each contract in each locked month equals the Contract profitability page for that payroll, to the kobo", async () => {
    const r = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04` });
    expect(r.months).toEqual([`${YEAR}-03`, `${YEAR}-04`]);
    expect(r.contracts.map((c) => c.contractId).sort()).toEqual([w.contractA.id, w.contractB.id].sort());
    for (const [mk, run] of [[`${YEAR}-03`, marchRun], [`${YEAR}-04`, aprilRun]] as const) {
      const page = await contractProfitability(w.admin, run.id);
      expect(page).toHaveLength(2);
      for (const p of page) {
        const line = r.contracts.find((c) => c.contractId === p.contractId)!.byMonth[mk];
        expect(line.revenue).toBe(k(p.revenue));
        expect(line.cost).toBe(k(p.cost));
        expect(line.otherCosts).toBe(k(p.otherCosts));
        expect(line.backOfficeCharges).toBe(k(p.backOfficeCharges));
        expect(line.grossContribution).toBe(k(p.grossContribution));
        expect(line.netContribution).toBe(k(p.netContribution));
      }
    }
  });

  it("a contract's total is its months added; a month's total is its contracts added; the grand total is both", async () => {
    const r = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04` });
    for (const c of r.contracts) {
      expect(c.total.revenue).toBe(c.byMonth[`${YEAR}-03`].revenue + c.byMonth[`${YEAR}-04`].revenue);
      expect(c.total.netContribution).toBe(c.byMonth[`${YEAR}-03`].netContribution + c.byMonth[`${YEAR}-04`].netContribution);
    }
    for (const mk of r.months) {
      expect(r.monthTotals[mk].revenue).toBe(r.contracts.reduce((s, c) => s + c.byMonth[mk].revenue, 0));
      expect(r.monthTotals[mk].netContribution).toBe(r.contracts.reduce((s, c) => s + c.byMonth[mk].netContribution, 0));
    }
    expect(r.total.revenue).toBe(r.contracts.reduce((s, c) => s + c.total.revenue, 0));
    expect(r.total.revenue).toBe(r.months.reduce((s, mk) => s + r.monthTotals[mk].revenue, 0));
    expect(r.total.revenue).toBeGreaterThan(0);
  });

  it("the months chosen are the months shown: one month gives one column; a month with no payroll is an empty column, not an error", async () => {
    const one = await profitabilityTrend(w.admin, { from: `${YEAR}-04`, to: `${YEAR}-04` });
    expect(one.months).toEqual([`${YEAR}-04`]);
    const page = await contractProfitability(w.admin, aprilRun.id);
    expect(one.total.revenue).toBe(page.reduce((s, p) => s + k(p.revenue), 0));
    const wide = await profitabilityTrend(w.admin, { from: `${YEAR}-02`, to: `${YEAR}-04` });
    expect(wide.months).toEqual([`${YEAR}-02`, `${YEAR}-03`, `${YEAR}-04`]);
    expect(wide.monthTotals[`${YEAR}-02`].revenue).toBe(0);
    expect(wide.monthsWithoutPayroll).toEqual([`${YEAR}-02`]);
  });

  it("a payroll that is not locked is left out, even inside the range", async () => {
    const r = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-05` });
    expect(r.months).toHaveLength(3);
    expect(r.monthTotals[`${YEAR}-05`].revenue).toBe(0);
    expect(r.monthsWithoutPayroll).toEqual([`${YEAR}-05`]);
    expect(r.runsIncluded).toBe(2);
    // the unlocked payroll does have allocations, so leaving it out is a rule of the report and not an accident of the data
    expect(await db.payrollAllocation.count({ where: { runId: mayRun.id } })).toBeGreaterThan(0);
  });
});

describe("filters: by contract and by site", () => {
  it("a contract filter shows only that contract, and its total is unchanged by the filter", async () => {
    const all = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04` });
    const onlyB = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04`, contractId: w.contractB.id });
    expect(onlyB.contracts.map((c) => c.contractId)).toEqual([w.contractB.id]);
    expect(onlyB.total.netContribution).toBe(all.contracts.find((c) => c.contractId === w.contractB.id)!.total.netContribution);
  });

  it("a site filter counts only that site's pay and billing; the sites of a contract add up to the contract's gross contribution", async () => {
    const all = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04` });
    const a = all.contracts.find((c) => c.contractId === w.contractA.id)!;
    expect(a.sites.map((s) => s.beatId).sort()).toEqual([w.beatA1.id, w.beatA2.id].sort());
    expect(a.sites.reduce((s, x) => s + x.grossContribution, 0)).toBe(a.total.grossContribution);
    expect(a.sites.reduce((s, x) => s + x.revenue, 0)).toBe(a.total.revenue);

    const site1 = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04`, beatId: w.beatA1.id });
    expect(site1.contracts.map((c) => c.contractId)).toEqual([w.contractA.id]);
    const expected = a.sites.find((s) => s.beatId === w.beatA1.id)!;
    expect(site1.total.revenue).toBe(expected.revenue);
    expect(site1.total.cost).toBe(expected.cost);
    expect(site1.total.revenue).toBeLessThan(a.total.revenue);
  });
});

describe("the unprofitable flag: the viewer's own threshold on net margin", () => {
  it("at 0 it flags the contract that loses money after back office and not the one that does not; the flag is the exact rule in lib/profitability", async () => {
    const r = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04`, thresholdPct: "0" });
    const a = r.contracts.find((c) => c.contractId === w.contractA.id)!;
    const b = r.contracts.find((c) => c.contractId === w.contractB.id)!;
    expect(b.total.netContribution).toBeLessThan(0);
    expect(a.total.netContribution).toBeGreaterThan(0);
    expect(b.unprofitable).toBe(true);
    expect(a.unprofitable).toBe(false);
    expect(b.unprofitableMonths).toEqual([`${YEAR}-03`, `${YEAR}-04`]);
    expect(a.unprofitableMonths).toEqual([]);
    expect(r.unprofitableCount).toBe(1);
    for (const c of r.contracts) expect(c.unprofitable).toBe(isUnprofitable(c.total, pctToRate("0")));
  });

  it("a higher threshold flags more, and the threshold is echoed back so the page can show it", async () => {
    const r = await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-04`, thresholdPct: "99" });
    expect(r.thresholdPct).toBe("99");
    expect(r.unprofitableCount).toBe(2);
  });

  it("without a threshold it uses 0, and it refuses one that is negative, over 100 or not a number", async () => {
    expect((await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-03` })).thresholdPct).toBe("0");
    for (const bad of ["-1", "101", "abc", "5.12345"]) await expect(profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-03`, thresholdPct: bad })).rejects.toThrow();
  });
});

describe("the months the page opens on", () => {
  it("are the six months ending with the latest LOCKED payroll (April 2085 here; the calculated May payroll does not move it)", async () => {
    expect(await defaultTrendRange(w.admin)).toEqual({ from: `${YEAR - 1}-11`, to: `${YEAR}-04` });
  });

  it("with no locked payroll yet are the six months ending with the month of the date given", async () => {
    const other = await isolatedOrg();
    const empty = { userId: `${other.org.code}-u`, orgId: other.org.id, role: "COMPANY_ADMIN" as const, name: "Empty", email: `e@${other.org.code.toLowerCase()}.test`, employeeId: null };
    expect(await defaultTrendRange(empty, new Date("2027-02-10T00:00:00Z"))).toEqual({ from: "2026-09", to: "2027-02" });
  });
});

describe("what it refuses and what it never shows", () => {
  it("refuses a reversed range, a bad month and more than 24 months", async () => {
    await expect(profitabilityTrend(w.admin, { from: `${YEAR}-04`, to: `${YEAR}-03` })).rejects.toThrow(/before/i);
    await expect(profitabilityTrend(w.admin, { from: "2085-3", to: "2085-4" })).rejects.toThrow(/month/i);
    await expect(profitabilityTrend(w.admin, { from: "2083-01", to: "2085-03" })).rejects.toThrow(/24/);
  });

  it("never shows another company's figures, even when asked for its contract or site by id", async () => {
    const other = await isolatedOrg();
    const stranger = { userId: `${other.org.code}-u`, orgId: other.org.id, role: "COMPANY_ADMIN" as const, name: "Other", email: `o@${other.org.code.toLowerCase()}.test`, employeeId: null };
    const mine = await profitabilityTrend(stranger, { from: `${YEAR}-03`, to: `${YEAR}-04` });
    expect(mine.contracts).toEqual([]);
    expect(mine.total.revenue).toBe(0);
    const byId = await profitabilityTrend(stranger, { from: `${YEAR}-03`, to: `${YEAR}-04`, contractId: w.contractA.id, beatId: w.beatA1.id });
    expect(byId.contracts).toEqual([]);
    expect(byId.runsIncluded).toBe(0);
  });

  it("changes nothing: the payroll, allocations and invoices are the same after reading", async () => {
    const before = await db.payrollAllocation.aggregate({ where: { organizationId: w.admin.orgId }, _sum: { clientBilling: true, grossAmount: true }, _count: true });
    const auditBefore = await db.auditLog.count({ where: { organizationId: w.admin.orgId } });
    await profitabilityTrend(w.admin, { from: `${YEAR}-03`, to: `${YEAR}-05`, thresholdPct: "10" });
    const after = await db.payrollAllocation.aggregate({ where: { organizationId: w.admin.orgId }, _sum: { clientBilling: true, grossAmount: true }, _count: true });
    expect(after).toEqual(before);
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId } })).toBe(auditBefore);
  });
});
