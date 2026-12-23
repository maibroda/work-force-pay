import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d, eachDay, iso } from "@/lib/dates";
import { num } from "@/lib/money";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createEmployee } from "@/server/services/employees";
import { applyForLeave, decideLeave, updateLeavePolicy } from "@/server/services/leave";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { approveBasis, proposeBasis } from "@/server/services/pay-basis";
import { approveRun, createPeriod, lockRun, payrollBillingPreview, runPayroll, submitForApproval } from "@/server/services/payroll";
import { payrollByContractAndCategory } from "@/server/services/reports";
import { createStructure } from "@/server/services/structures";
import { copyStatutoryRules } from "@/server/services/statutory";
import { attendanceActor } from "../attendance-fixture";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * E3b-1: the payroll billing preview (docs/plans/e3b-attendance-invoice.md). It runs payroll's own calculation for the people who have days at one client and says what each would be billed,
 * and saves NOTHING. The proof that it bills exactly what payroll bills is to compare it, to the kobo, with what a real calculated run saves for the same days. Invented company, invented year (2089).
 */
const Y = 2089;
const M = 3; // March: 31 days
const DAYS = eachDay(d(`${Y}-03-01`), d(`${Y}-03-31`));
const ds = (n: number) => `${Y}-03-${String(n).padStart(2, "0")}`;

async function world() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await attendanceActor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await attendanceActor(t.org.id, "HR_ADMIN", tag);
  const ops = await attendanceActor(t.org.id, "OPERATIONS", tag);
  const payroll = await attendanceActor(t.org.id, "PAYROLL_ADMIN", tag);
  const fin = await attendanceActor(t.org.id, "FINANCE", tag);
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `PB PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `PB-${tag}`,
    name: `PB structure ${tag}`,
    effectiveFrom: `${Y}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const makeContract = async (clientId: string, label: string, rate: number) => {
    const contract = await createContract(admin, { clientId, name: `PB ${label} ${tag}`, startDate: `${Y}-01-01`, defaultStructureId: structure.id, operativeSharePct: 45 });
    await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: rate, effectiveFrom: `${Y}-01-01` });
    const beat = await createBeat(admin, { contractId: contract.id, name: `PB Site ${label} ${tag}`, approvedStrength: 8 });
    return { contract, beat };
  };
  const clientA = await createClient(admin, { name: `PB Client A ${tag}` });
  const clientB = await createClient(admin, { name: `PB Client B ${tag}` });
  const a1 = await makeContract(clientA.id, "A1", 150000); // the company's paid-days rule
  const a2 = await makeContract(clientA.id, "A2", 200000); // a working-days basis (set below)
  const b1 = await makeContract(clientB.id, "B1", 180000);
  const guard = async (label: string, site: { beat: { id: string } }, from = `${Y}-03-01`) => {
    const e = await createEmployee(hr, {
      firstName: "Pb",
      lastName: `${label}${tag}`,
      employmentDate: `${Y - 1}-06-01`,
      categoryId: t.guardId,
      stateOfResidence: "Lagos",
      nhfContributes: true,
      taxId: `TIN${tag}${label}1234`,
      pfa: pfa.name,
      pensionPin: `PEN${tag}${label}98`,
      bankName: "GTBank",
      accountNumber: `73${String(Date.now()).slice(-7)}${label.length}`,
      accountName: `PB ${label} ${tag}`,
    });
    await deployEmployee(ops, { employeeId: e.id, beatId: site.beat.id, startDate: from, shift: "DAY" });
    return e;
  };
  const present = (employeeId: string, beatId: string, dates: string[], status: "PRESENT" | "ABSENT" = "PRESENT") => recordAttendance(ops, dates.map((date) => ({ employeeId, beatId, date, status, shift: "DAY" as const })));
  const wdBasis = async (contractId: string, over: Record<string, unknown> = {}) => {
    const p = await proposeBasis(admin, { contractId, basis: "WORKING_DAYS", effectiveFrom: `${Y}-03-01`, reason: "Agreed with the client", ...over } as never);
    await approveBasis(payroll, p.id);
  };
  return { t, tag, admin, hr, ops, payroll, fin, clientA, clientB, a1, a2, b1, guard, present, wdBasis };
}
type W = Awaited<ReturnType<typeof world>>;

/** The awkward mix: a full-month guard, a part-month guard with an absence, a guard on approved unpaid leave, a guard on the working-days contract, and a guard who moves from client A's site to client B's. */
async function mix(w: W) {
  const all = DAYS.map(iso);
  const full = await w.guard("Full", w.a1);
  await w.present(full.id, w.a1.beat.id, all);
  const part = await w.guard("Part", w.a1, ds(10));
  await w.present(part.id, w.a1.beat.id, all.slice(9)); // from the 10th
  await w.present(part.id, w.a1.beat.id, [ds(20)], "ABSENT"); // an absent day (replaces the present one)
  const leave = await w.guard("Leave", w.a1);
  await w.present(leave.id, w.a1.beat.id, all);
  await updateLeavePolicy(w.hr, { annualDays: 10, eligibilityMonths: 12, workingDaysPerWeek: 5, unpaidLeaveEnabled: true } as never);
  const req = await applyForLeave(w.hr, { employeeId: leave.id, startDate: ds(2), endDate: ds(6), unpaid: true });
  await decideLeave(w.admin, req.id, "APPROVED", "Agreed");
  await w.wdBasis(w.a2.contract.id);
  const wd = await w.guard("Wd", w.a2);
  await w.present(wd.id, w.a2.beat.id, all.slice(0, 25));
  const mover = await w.guard("Mover", w.a1);
  await deployEmployee(w.ops, { employeeId: mover.id, beatId: w.b1.beat.id, startDate: ds(16), shift: "DAY" });
  await w.present(mover.id, w.a1.beat.id, all.slice(0, 15));
  await w.present(mover.id, w.b1.beat.id, all.slice(15));
  const onlyB = await w.guard("OnlyB", w.b1);
  await w.present(onlyB.id, w.b1.beat.id, all);
  return { ...w, full, part, leave, wd, mover, onlyB };
}

/** What a real calculated run saved for this client: per contract and category, and per person. */
async function saved(w: W, runId: string, clientId: string) {
  const lines = (await payrollByContractAndCategory(w.payroll, runId)).filter((c) => c.clientId === clientId);
  const allocs = await db.payrollAllocation.findMany({ where: { runId, clientId }, include: { record: { select: { categoryName: true } } } });
  return { lines, allocs };
}
const counts = (orgId: string) =>
  Promise.all([db.payrollRun.count({ where: { organizationId: orgId } }), db.payrollRecord.count({ where: { organizationId: orgId } }), db.payrollAllocation.count({ where: { organizationId: orgId } }), db.auditLog.count({ where: { organizationId: orgId } }), db.journalEntry.count({ where: { organizationId: orgId } })]);

describe("the preview bills exactly what a real payroll run saves for the same days", () => {
  it("matches, to the kobo, per contract and category and per person, for each client, with a part month, an absence, unpaid leave, a working-days contract and a person who changed client", async () => {
    const w = await mix(await world());
    const period = await createPeriod(w.payroll, Y, M);
    const run = await runPayroll(w.payroll, period.id);
    for (const client of [w.clientA, w.clientB]) {
      const real = await saved(w, run.id, client.id);
      const prev = await payrollBillingPreview(w.fin, period.id, client.id);
      expect(real.lines.length).toBeGreaterThan(0);
      // per contract and category
      const shape = (xs: { contractId: string; categories: { categoryName: string; headcount: number; revenue: number; revenueRate: number }[] }[]) =>
        xs.flatMap((c) => c.categories.map((k) => `${c.contractId}|${k.categoryName}|${k.headcount}|${k.revenue}|${k.revenueRate}`)).sort();
      expect(shape(prev.contracts)).toEqual(shape(real.lines));
      // per person
      const key = (x: { employeeId: string; contractId: string | null; clientBilling: unknown }) => `${x.employeeId}|${x.contractId}|${num(x.clientBilling)}`;
      expect(prev.people.map(key).sort()).toEqual(real.allocs.filter((a) => num(a.clientBilling) > 0).map(key).sort());
      expect(prev.blocking).toEqual([]);
    }
    // the awkward people really are in it with different amounts: someone on unpaid leave bills less than the full month
    const a = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    const of = (id: string) => a.people.filter((p) => p.employeeId === id).reduce((s, p) => s + num(p.clientBilling), 0);
    expect(of(w.full.id)).toBeGreaterThan(of(w.leave.id));
    expect(of(w.full.id)).toBeGreaterThan(of(w.part.id));
    expect(of(w.mover.id)).toBeGreaterThan(0);
    expect(of(w.mover.id)).toBeLessThan(of(w.full.id)); // only the days at client A
    expect(a.people.some((p) => p.employeeId === w.onlyB.id)).toBe(false); // someone who only worked for client B is not client A's
  });

  it("matches payroll when the contract's paid-days basis changes the figure (the same days, the working-days basis versus the company's rule)", async () => {
    const w = await world();
    const e = await w.guard("Basis", w.a2);
    await w.present(e.id, w.a2.beat.id, DAYS.map(iso).slice(0, 20));
    const period = await createPeriod(w.payroll, Y, M);
    const before = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    await w.wdBasis(w.a2.contract.id);
    const after = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    expect(after.people[0].clientBilling).not.toEqual(before.people[0].clientBilling); // the basis moved the figure, so the preview follows the rule
    const run = await runPayroll(w.payroll, period.id);
    const real = await saved(w, run.id, w.clientA.id);
    expect(num(after.people[0].clientBilling)).toBe(num(real.allocs.find((a) => a.employeeId === e.id)!.clientBilling));
  });
});

describe("the preview saves nothing and does not need an open payroll", () => {
  it("writes no run, record, allocation, audit row or journal, even with no run at all", async () => {
    const w = await mix(await world());
    const period = await createPeriod(w.payroll, Y, M);
    const before = await counts(w.t.org.id);
    const prev = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    expect(prev.people.length).toBeGreaterThan(0);
    expect(await counts(w.t.org.id)).toEqual(before);
    expect(before[0]).toBe(0); // there was no run, and there still is none
    expect((await db.payrollPeriod.findUniqueOrThrow({ where: { id: period.id } })).status).toBe(period.status);
  });

  it("works for a locked period and leaves it locked, and equals what was saved", async () => {
    const w = await mix(await world());
    const period = await createPeriod(w.payroll, Y, M);
    const run = await runPayroll(w.payroll, period.id);
    await explainVariances(w.payroll, run.id);
    await submitForApproval(w.payroll, run.id);
    await approveRun(w.fin, run.id);
    await lockRun(w.fin, run.id);
    const locked = await db.payrollPeriod.findUniqueOrThrow({ where: { id: period.id } });
    expect(["LOCKED", "PAID", "CLOSED"]).toContain(locked.status);
    const before = await counts(w.t.org.id);
    const prev = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    expect(await counts(w.t.org.id)).toEqual(before);
    expect((await db.payrollPeriod.findUniqueOrThrow({ where: { id: period.id } })).status).toBe(locked.status);
    const real = await saved(w, run.id, w.clientA.id);
    expect(prev.contracts.reduce((s, c) => s + c.revenue, 0)).toBe(real.lines.reduce((s, c) => s + c.revenue, 0));
  });
});

describe("the preview covers one client and says when it cannot be trusted", () => {
  it("returns nothing for a client nobody worked for in the month", async () => {
    const w = await world();
    const quiet = await createClient(w.admin, { name: `PB Quiet ${w.tag}` });
    const period = await createPeriod(w.payroll, Y, M);
    const prev = await payrollBillingPreview(w.fin, period.id, quiet.id);
    expect(prev.people).toEqual([]);
    expect(prev.contracts).toEqual([]);
  });

  it("reports as blocking a contract that excludes public holidays while the year's holiday list is not confirmed, as a real payroll does", async () => {
    const w = await world();
    const e = await w.guard("Hol", w.a2);
    await w.present(e.id, w.a2.beat.id, DAYS.map(iso));
    await w.wdBasis(w.a2.contract.id, { excludePublicHolidays: true });
    const period = await createPeriod(w.payroll, Y, M);
    const prev = await payrollBillingPreview(w.fin, period.id, w.clientA.id);
    expect(prev.blocking.join(" ")).toMatch(/public holidays .* not been confirmed/i);
    const run = await runPayroll(w.payroll, period.id);
    const critical = await db.payrollValidationIssue.findMany({ where: { runId: run.id, code: "HOLIDAYS_UNCONFIRMED" } });
    expect(critical.length).toBe(1); // the real payroll raises the same finding
  });
});

describe("who may ask, and whose data", () => {
  it("refuses someone without the right to manage payments, and another company's period or client", async () => {
    const w = await world();
    const other = await world();
    const period = await createPeriod(w.payroll, Y, M);
    const otherPeriod = await createPeriod(other.payroll, Y, M);
    await expect(payrollBillingPreview(await attendanceActor(w.t.org.id, "EMPLOYEE", w.tag), period.id, w.clientA.id)).rejects.toThrow(/permission/i);
    await expect(payrollBillingPreview(w.fin, otherPeriod.id, w.clientA.id)).rejects.toThrow(/period not found/i);
    await expect(payrollBillingPreview(w.fin, period.id, other.clientA.id)).rejects.toThrow(/client not found/i);
  });
});
