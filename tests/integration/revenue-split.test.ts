import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d, eachDay, iso } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import type { Ctx } from "@/lib/auth/context";
import { koboFromNaira } from "@/lib/money-exact";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { approveRun, createPeriod, lockRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { cancelInvoice, generateInvoices, recordDeduction } from "@/server/services/billing";
import { decideNote, raiseNote } from "@/server/services/client-notes";
import { recordClientReceipt, reverseAllocation } from "@/server/services/receipts";
import { profitabilityTrend } from "@/server/services/profitability-trend";
import { defaultRevenueRange, revenueSplit } from "@/server/services/revenue-split";
import { copyStatutoryRules } from "@/server/services/statutory";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * RECOGNISED, INVOICED AND COLLECTED REVENUE (G7 of the core workflow audit, decision D6). A read-only report by client and month.
 *
 * Built in a company of its own with invented people. Months are in 2026 and earlier than today because a receipt and a credit note cannot be dated in the future.
 *   September 2026 and October 2026: payroll locked.   November 2026: payroll calculated but NOT locked.   December 2026: only the deduction recorded today falls in it.
 * The tests run in order: each one builds on what the one before it recorded (the invoices, then the note, then the receipts).
 */
const FROM = "2026-09";
const TO = "2026-12";
const k = (n: number) => koboFromNaira(n);
const money = (n: unknown) => koboFromNaira(Number(n));

type World = Awaited<ReturnType<typeof build>>;

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `rev.${role.toLowerCase()}.${tag}@rev.test`.toLowerCase(), name: `Rev ${role}`, role, passwordHash: "x" } });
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
  const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Rev PFA ${tag}`, createdBy: "Test" } });
  const structure = await createStructure(payroll, {
    code: `RV-${tag}`,
    name: `Rev structure ${tag}`,
    effectiveFrom: "2026-01-01",
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  const client = await createClient(admin, { name: `Rev Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Rev ${tag}`, startDate: "2026-01-01", defaultStructureId: structure.id, operativeSharePct: 45 });
  await addContractRate(admin, { contractId: contract.id, categoryId: t.guardId, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: "2026-01-01" });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Site ${tag}`, approvedStrength: 2 });
  const people: Array<{ id: string; beatId: string }> = [];
  for (let n = 1; n <= 2; n++) {
    const e = await createEmployee(hr, {
      firstName: "Rev",
      lastName: `P${n}${tag}`,
      employmentDate: "2025-06-01",
      categoryId: t.guardId,
      stateOfResidence: "Lagos",
      taxId: `TIN${tag}${n}0000`,
      pfa: pfa.name,
      pensionPin: `PEN${tag}${n}000`,
      bankName: "GTBank",
      accountNumber: `${70 + n}${String(Date.now()).slice(-8)}`,
      accountName: `REV P${n} ${tag}`,
    });
    await deployEmployee(ops, { employeeId: e.id, beatId: beat.id, startDate: "2026-09-01" });
    people.push({ id: e.id, beatId: beat.id });
  }
  // a second company, to prove nothing crosses over
  const other = await isolatedOrg();
  return { t, admin, ops, payroll, fin, tag, client, contract, people, other, otherAdmin: await actor(other.org.id, "COMPANY_ADMIN", `${tag}o`) };
}

async function month(w: World, m: number, lock: boolean) {
  const last = new Date(Date.UTC(2026, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  for (const p of w.people)
    await recordAttendance(w.ops, eachDay(d(`2026-${mm}-01`), d(`2026-${mm}-${last}`)).map((dt) => ({ employeeId: p.id, beatId: p.beatId, date: iso(dt), status: "PRESENT" as const, shift: "DAY" as const })));
  const period = await createPeriod(w.payroll, 2026, m);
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
let sepRun: { id: string };
let octRun: { id: string };

beforeAll(async () => {
  w = await build();
  sepRun = await month(w, 9, true);
  octRun = await month(w, 10, true);
  await month(w, 11, false);
}, 900_000);

const rowOf = async (opts: { from?: string; to?: string; clientId?: string } = {}) => {
  const r = await revenueSplit(w.fin, { from: opts.from ?? FROM, to: opts.to ?? TO, clientId: opts.clientId });
  return { r, c: r.clients.find((x) => x.clientId === w.client.id) };
};

describe("service value: what locked payrolls bill, the same figures as Profitability by month", () => {
  it("equals the revenue of Profitability by month for each locked month, to the kobo", async () => {
    const trend = await profitabilityTrend(w.fin, { from: FROM, to: TO });
    const { c } = await rowOf();
    expect(c).toBeDefined();
    for (const m of ["2026-09", "2026-10"]) {
      expect(c!.byMonth[m].serviceValue).toBeGreaterThan(0);
      expect(c!.byMonth[m].serviceValue).toBe(trend.monthTotals[m].revenue);
    }
  });

  it("leaves out a payroll that is not locked, says so, and does not call the month zero revenue", async () => {
    const { r, c } = await rowOf();
    expect(c!.byMonth["2026-11"].serviceValue).toBe(0);
    expect(r.unlockedRuns).toBe(1);
    expect(r.monthsWithoutPayroll).toEqual(["2026-11", "2026-12"]);
    expect(r.runsIncluded).toBe(2);
  });

  it("nothing is invoiced or collected yet: it is all unbilled", async () => {
    const { c } = await rowOf();
    expect(c!.total.invoiced).toBe(0);
    expect(c!.total.collected).toBe(0);
    expect(c!.total.unbilled).toBe(c!.total.serviceValue);
  });
});

describe("invoiced: invoices posted, before VAT", () => {
  it("an invoice for September equals September's service value, so September has nothing unbilled and October all of it", async () => {
    await generateInvoices(w.fin, sepRun.id);
    const inv = await db.clientInvoice.findFirstOrThrow({ where: { organizationId: w.t.org.id, runId: sepRun.id } });
    const { c } = await rowOf();
    expect(c!.byMonth["2026-09"].invoicedNet).toBe(money(inv.subtotal));
    expect(c!.byMonth["2026-09"].invoicedVat).toBe(money(inv.vatAmount));
    expect(c!.byMonth["2026-09"].invoicedWithVat).toBe(money(inv.totalAmount));
    expect(c!.byMonth["2026-09"].unbilled).toBe(0);
    expect(c!.byMonth["2026-10"].unbilled).toBe(c!.byMonth["2026-10"].serviceValue);
    expect(c!.unbilledRunning["2026-10"]).toBe(c!.byMonth["2026-10"].serviceValue);
  });

  it("an invoice that is later cancelled is not counted, so its month is unbilled again", async () => {
    await generateInvoices(w.fin, octRun.id);
    let { c } = await rowOf();
    expect(c!.byMonth["2026-10"].unbilled).toBe(0);
    const inv = await db.clientInvoice.findFirstOrThrow({ where: { organizationId: w.t.org.id, runId: octRun.id } });
    await cancelInvoice(w.fin, inv.id, "Test: cancelled to prove it is not counted");
    ({ c } = await rowOf());
    expect(c!.byMonth["2026-10"].invoicedNet).toBe(0);
    expect(c!.byMonth["2026-10"].unbilled).toBe(c!.byMonth["2026-10"].serviceValue);
  });
});

describe("credit notes reduce recognised and invoiced revenue in the month they are issued", () => {
  it("a credit note dated in November lowers November's recognised and invoiced, and leaves unbilled alone", async () => {
    const sepInv = await db.clientInvoice.findFirstOrThrow({ where: { organizationId: w.t.org.id, runId: sepRun.id } });
    const note = await raiseNote(w.fin, { type: "CREDIT", invoiceId: sepInv.id, noteDate: "2026-11-05", reasonCode: "SERVICE_CREDIT", reason: "Test: a post was not covered for two days", netAmount: 20_000, vatAmount: 0 });
    // pending: not counted
    expect((await rowOf())!.c!.byMonth["2026-11"].creditNotesNet).toBe(0);
    await decideNote(w.admin, note.id, true);
    const { c } = await rowOf();
    const nov = c!.byMonth["2026-11"];
    expect(nov.creditNotesNet).toBe(k(20_000));
    expect(nov.recognised).toBe(k(-20_000));
    expect(nov.invoiced).toBe(k(-20_000));
    expect(nov.unbilled).toBe(0);
    expect(c!.byMonth["2026-09"].recognised).toBe(c!.byMonth["2026-09"].serviceValue); // September itself is not rewritten
  });
});

describe("collected: cash applied, with tax withheld and deductions shown beside it, never inside it", () => {
  it("a receipt applied to September's invoice: cash in the month it took effect, tax withheld separate", async () => {
    const sepInv = await db.clientInvoice.findFirstOrThrow({ where: { organizationId: w.t.org.id, runId: sepRun.id } });
    await recordClientReceipt(w.fin, {
      clientId: w.client.id,
      amount: 100_000,
      receivedDate: "2026-10-15",
      reference: `RV-${w.tag}-1`,
      whtWithheld: 5_000,
      whtReference: `WHT-${w.tag}`,
      allocations: [{ invoiceId: sepInv.id, cash: 100_000, wht: 5_000 }],
    });
    const { c } = await rowOf();
    expect(c!.byMonth["2026-10"].cash).toBe(k(100_000));
    expect(c!.byMonth["2026-10"].collected).toBe(k(100_000));
    expect(c!.byMonth["2026-10"].whtApplied).toBe(k(5_000));
    expect(c!.byMonth["2026-10"].settledOtherwise).toBe(k(5_000));
    expect(c!.byMonth["2026-10"].settledTotal).toBe(k(105_000));
    expect(c!.byMonth["2026-09"].collected).toBe(0);
  });

  it("a receipt held as an advance is not collected on any invoice, and is shown as held", async () => {
    await recordClientReceipt(w.fin, { clientId: w.client.id, amount: 50_000, receivedDate: "2026-11-20", reference: `RV-${w.tag}-2`, allocations: [] });
    const { r, c } = await rowOf();
    expect(c!.total.cash).toBe(k(100_000));
    expect(c!.heldUnapplied).toBe(k(50_000));
    expect(r.heldUnapplied).toBe(k(50_000));
  });

  it("a deduction the client applies shows in the month it was recorded (today's), as settled otherwise, not as cash", async () => {
    const sepInv = await db.clientInvoice.findFirstOrThrow({ where: { organizationId: w.t.org.id, runId: sepRun.id } });
    await recordDeduction(w.fin, { invoiceId: sepInv.id, type: "OTHER", amount: 1_000, reason: "Test: an agreed deduction by the client", supportingDocument: "TEST-DOC-1" });
    const { c } = await rowOf();
    const december = c!.byMonth["2026-12"];
    expect(december.deductions).toBe(k(1_000));
    expect(december.collected).toBe(0);
    expect(c!.total.settledTotal).toBe(k(106_000));
  });

  it("the collection ratio is settled (cash, tax withheld, deductions) over invoiced with VAT, from the summed parts (G10, option A)", async () => {
    const { c } = await rowOf();
    const invoicedWithVat = c!.total.invoicedWithVat;
    expect(invoicedWithVat).toBeGreaterThan(0);
    expect(c!.total.collectionRatioHundredths).toBe(Math.round((k(106_000) * 10_000) / invoicedWithVat));
    expect(c!.total.cashRatioHundredths).toBe(Math.round((k(100_000) * 10_000) / invoicedWithVat));
    // September was invoiced but nothing settled in September itself; October has no invoice (it was cancelled), so its ratio is "nothing", not zero
    expect(c!.byMonth["2026-09"].collectionRatioHundredths).toBe(0);
    expect(c!.byMonth["2026-10"].collectionRatioHundredths).toBeNull();
    expect(c!.byMonth["2026-11"].collectionRatioHundredths).toBeNull();
  });

  it("an allocation that is reversed is no longer counted as cash, and the money goes back to being held", async () => {
    const alloc = await db.receiptAllocation.findFirstOrThrow({ where: { organizationId: w.t.org.id, reversedAt: null } });
    await reverseAllocation(w.fin, alloc.id, "Test: applied to the wrong invoice");
    const { c } = await rowOf();
    expect(c!.total.cash).toBe(0);
    expect(c!.total.whtApplied).toBe(0);
    expect(c!.heldUnapplied).toBe(k(155_000));
  });
});

describe("totals, filters and reading only", () => {
  it("the grand total is the sum of the months, and the month totals the sum of the clients", async () => {
    const { r, c } = await rowOf();
    const months = r.months;
    expect(months).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(r.total.serviceValue).toBe(months.reduce((s, m) => s + r.monthTotals[m].serviceValue, 0));
    expect(r.total.invoicedNet).toBe(c!.total.invoicedNet);
    expect(r.total.recognised).toBe(c!.total.serviceValue - k(20_000));
  });

  it("filtering to the client gives the same row", async () => {
    const all = await rowOf();
    const one = await rowOf({ clientId: w.client.id });
    expect(one.r.clients.length).toBe(1);
    expect(one.c!.total).toEqual(all.c!.total);
  });

  it("only reads: no invoice, receipt, note or audit entry is created", async () => {
    const count = async () => [await db.clientInvoice.count({ where: { organizationId: w.t.org.id } }), await db.clientReceipt.count({ where: { organizationId: w.t.org.id } }), await db.clientNote.count({ where: { organizationId: w.t.org.id } }), await db.auditLog.count({ where: { organizationId: w.t.org.id } })];
    const before = await count();
    await revenueSplit(w.fin, { from: FROM, to: TO });
    await defaultRevenueRange(w.fin);
    expect(await count()).toEqual(before);
  });

  it("opens on the six months ending with the latest locked payroll", async () => {
    expect(await defaultRevenueRange(w.fin)).toEqual({ from: "2026-05", to: "2026-10" });
  });

  it("refuses a month that is not a month, a reversed range and more than 24 months", async () => {
    await expect(revenueSplit(w.fin, { from: "2026-13", to: TO })).rejects.toThrow(/isn't a month/);
    await expect(revenueSplit(w.fin, { from: TO, to: FROM })).rejects.toThrow(/before the first month/);
    await expect(revenueSplit(w.fin, { from: "2024-01", to: "2026-03" })).rejects.toThrow(/at most 24/);
  });
});

describe("access and company isolation", () => {
  it("another company sees none of this company's figures, and cannot name its client", async () => {
    const theirs = await revenueSplit(w.otherAdmin, { from: FROM, to: TO });
    expect(theirs.clients).toEqual([]);
    expect(theirs.total.serviceValue).toBe(0);
    expect(theirs.heldUnapplied).toBe(0);
    await expect(revenueSplit(w.otherAdmin, { from: FROM, to: TO, clientId: w.client.id })).rejects.toThrow(/Client not found/);
  });

  it("a role without analytics access is refused", async () => {
    const employee: Ctx = { ...w.fin, role: "EMPLOYEE", userId: `rev-emp-${w.tag}` };
    await expect(revenueSplit(employee, { from: FROM, to: TO })).rejects.toThrow();
    await expect(defaultRevenueRange(employee)).rejects.toThrow();
  });
});
