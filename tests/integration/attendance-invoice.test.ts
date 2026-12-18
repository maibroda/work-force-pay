import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import { num, round2 } from "@/lib/money";
import { addContractRate, createBeat, createContract, setContractInvoiceBasis } from "@/server/services/clients";
import { recordAttendance } from "@/server/services/operations";
import { approveBasis, proposeBasis } from "@/server/services/pay-basis";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { payrollByContractAndCategory } from "@/server/services/reports";
import { ensureDefaultChart } from "@/server/services/accounting";
import { copyStatutoryRules } from "@/server/services/statutory";
import { setAttendanceLockEnabled, lockAttendancePeriod, unlockAttendancePeriod } from "@/server/services/attendance-lock";
import { approveInvoice, cancelInvoice, createAttendanceInvoice, previewAttendanceInvoice, submitInvoice } from "@/server/services/billing";
import { checkLedgerIntegrity } from "@/server/services/ledger-integrity";
import { attendanceActor, attendanceWorld } from "../attendance-fixture";

/**
 * E3b-2b: an invoice from locked attendance (docs/plans/e3b-attendance-invoice.md). It bills exactly what payroll would bill for the same days (the payroll billing preview), only for a contract set to
 * invoice on attendance, only for a finished month whose attendance is locked, once per client and month. October 2026 is the month used (finished). Invented company, people and figures.
 */
const Y = 2026;
const OCT = "2026-10";
const ds = (n: number) => `${OCT}-${String(n).padStart(2, "0")}`;
const why = "Agreed with the client: bill from the signed attendance sheets";

// another test counts every contract in the shared test database and expects none on attendance, so these companies put theirs back at the end
const used: string[] = [];
afterAll(async () => {
  await db.contract.updateMany({ where: { organizationId: { in: used } }, data: { invoiceBasis: "PAYROLL_LOCKED" } });
});

async function world(opts: { lock?: boolean; basis?: boolean; period?: boolean; second?: boolean } = {}) {
  const { lock = true, basis = true, period = true, second = false } = opts;
  const w = await attendanceWorld(Y);
  used.push(w.t.org.id);
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction(async (tx) => {
    await copyStatutoryRules(tx, dss.id, w.t.org.id);
    await ensureDefaultChart(tx, w.t.org.id);
  });
  const locker = await attendanceActor(w.t.org.id, "OPERATIONS", w.tag, 3);
  const fin2 = await attendanceActor(w.t.org.id, "FINANCE", w.tag, 2);
  const entry = (employeeId: string, beatId: string, date: string) => ({ employeeId, beatId, date, status: "PRESENT" as const, shift: "DAY" as const });
  const all = Array.from({ length: 31 }, (_, i) => ds(i + 1));
  await recordAttendance(w.ops, all.map((x) => entry(w.emp.id, w.beat.id, x))); // a full month
  await recordAttendance(w.ops, all.slice(9).map((x) => entry(w.emp2.id, w.beat.id, x))); // from the 10th
  // a second contract of the same client that stays with the payroll, with October attendance of its own (recorded before the lock, as nothing can be added after it)
  let k2: { id: string } | null = null;
  if (second) {
    k2 = await createContract(w.admin, { clientId: w.client.id, name: `Att Contract Two ${w.tag}`, startDate: `${Y}-01-01`, defaultStructureId: w.contract.defaultStructureId!, operativeSharePct: 45 });
    await addContractRate(w.admin, { contractId: k2.id, categoryId: w.t.guardId, salaryStructureId: w.contract.defaultStructureId!, agreedRate: 150000, effectiveFrom: `${Y}-01-01` });
    const beat2 = await createBeat(w.admin, { contractId: k2.id, name: `Att Site Two ${w.tag}`, approvedStrength: 5 });
    await recordAttendance(w.ops, all.slice(0, 9).map((x) => entry(w.emp2.id, beat2.id, x))); // emp2's first nine days are at the other contract's site
  }
  if (lock) {
    await setAttendanceLockEnabled(w.admin, true);
    await lockAttendancePeriod(locker, { clientId: w.client.id, month: OCT });
  }
  if (basis) await setContractInvoiceBasis(w.admin, { contractId: w.contract.id, basis: "ATTENDANCE_LOCKED", reason: why });
  const per = period ? await createPeriod(w.payroll, Y, 10) : null;
  const ask = (over: Record<string, unknown> = {}) => ({ clientId: w.client.id, month: OCT, vatPct: 7.5, whtPct: 0, ...over });
  return { ...w, locker, fin2, per, ask, entry, all, k2 };
}
type W = Awaited<ReturnType<typeof world>>;
const counts = (orgId: string) => Promise.all([db.clientInvoice.count({ where: { organizationId: orgId } }), db.auditLog.count({ where: { organizationId: orgId } }), db.journalEntry.count({ where: { organizationId: orgId } })]);

describe("what it bills: exactly what payroll bills for the same days", () => {
  it("equals what a real payroll saves for the contract, per category and in total, and shows headcount and rate the same way", async () => {
    const w = await world();
    const inv = await createAttendanceInvoice(w.fin, w.ask());
    const run = await runPayroll(w.payroll, w.per!.id);
    const real = (await payrollByContractAndCategory(w.payroll, run.id)).filter((c) => c.contractId === w.contract.id);
    expect(real.length).toBe(1);
    expect(num(inv.subtotal)).toBe(real[0].revenue);
    const lines = await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id }, orderBy: { sortOrder: "asc" } });
    expect(lines.map((l) => `${l.categoryName}|${l.headcount}|${num(l.rate)}|${num(l.amount)}`)).toEqual(real[0].categories.map((k) => `${k.categoryName}|${k.headcount}|${k.revenueRate}|${k.revenue}`));
    expect(lines.every((l) => l.contractId === w.contract.id)).toBe(true);
    expect(lines.reduce((s, l) => s + num(l.headcount), 0)).toBe(2); // two guards worked
  });

  it("is a full invoice: attendance source, the month, no run, month-end date, the 90/10 split, VAT on the indirect charge added to the invoice value", async () => {
    const w = await world();
    const inv = await createAttendanceInvoice(w.fin, w.ask());
    const row = await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(row.source).toBe("ATTENDANCE");
    expect(row.billingMonth?.toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(row.runId).toBeNull();
    expect(row.periodId).toBeNull();
    expect(row.invoiceDate.toISOString().slice(0, 10)).toBe("2026-10-31");
    expect(row.dueDate.getTime()).toBeGreaterThan(row.invoiceDate.getTime());
    expect(row.status).toBe("ISSUED"); // approval is off by default
    expect(num(row.totalDirectCharge) + num(row.totalIndirectCharge)).toBeCloseTo(num(row.subtotal), 2);
    expect(num(row.totalIndirectCharge)).toBeCloseTo(num(row.subtotal) * 0.1, 2);
    expect(num(row.vatPct)).toBe(7.5);
    expect(num(row.vatAmount)).toBe(round2(num(row.totalIndirectCharge) * 0.075));
    expect(num(row.totalAmount)).toBe(round2(num(row.subtotal) + num(row.vatAmount)));
    expect(row.generatedByUserId).toBe(w.fin.userId);
    expect((await checkLedgerIntegrity(w.t.org.id)).findings.filter((f) => f.check !== "PAYROLL_UNPOSTED")).toEqual([]); // posted, in balance
  });

  it("takes a typed invoice date (not before the month end) and refuses an earlier or an invalid one", async () => {
    const w = await world();
    await expect(createAttendanceInvoice(w.fin, w.ask({ invoiceDate: "2026-10-15" }))).rejects.toThrow(/not before/i);
    await expect(createAttendanceInvoice(w.fin, w.ask({ invoiceDate: "soon" }))).rejects.toThrow(/date/i);
    const inv = await createAttendanceInvoice(w.fin, w.ask({ invoiceDate: "2026-11-05" }));
    expect((await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } })).invoiceDate.toISOString().slice(0, 10)).toBe("2026-11-05");
  });

  it("bills only the contracts set to attendance: the client's other contract, which has October charges of its own, stays with the payroll", async () => {
    const w = await world({ second: true });
    const inv = await createAttendanceInvoice(w.fin, w.ask());
    const lines = await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id } });
    expect(new Set(lines.map((l) => l.contractId))).toEqual(new Set([w.contract.id]));
    // and the other contract really does have charges in the month: payroll bills it
    const run = await runPayroll(w.payroll, w.per!.id);
    const billed = (await payrollByContractAndCategory(w.payroll, run.id)).filter((c) => c.clientId === w.client.id);
    expect(new Set(billed.map((c) => c.contractId))).toEqual(new Set([w.contract.id, w.k2!.id]));
    expect(billed.find((c) => c.contractId === w.k2!.id)!.revenue).toBeGreaterThan(0);
    expect(num(inv.subtotal)).toBe(billed.find((c) => c.contractId === w.contract.id)!.revenue);
  });
});

describe("it shows the invoice before it is saved, and saves nothing doing so", () => {
  it("previewAttendanceInvoice equals the invoice that is then created, and writes nothing", async () => {
    const w = await world();
    const before = await counts(w.t.org.id);
    const p = await previewAttendanceInvoice(w.fin, w.ask());
    expect(await counts(w.t.org.id)).toEqual(before);
    const inv = await createAttendanceInvoice(w.fin, w.ask());
    expect(p.subtotal).toBe(num(inv.subtotal));
    expect(p.vatAmount).toBe(num(inv.vatAmount));
    expect(p.totalAmount).toBe(num(inv.totalAmount));
  });
});

describe("when it refuses (nothing is saved, and the words say what to do)", () => {
  const refused = async (w: W, over: Record<string, unknown>, message: RegExp, who = w.fin) => {
    const before = await counts(w.t.org.id);
    await expect(createAttendanceInvoice(who, w.ask(over))).rejects.toThrow(message);
    expect(await counts(w.t.org.id)).toEqual(before);
  };

  it("someone without the right to manage payments, or another company's client, or a month that is not a month", async () => {
    const w = await world();
    const other = await world();
    for (const who of [w.auditor, w.hr, w.ops]) await expect(createAttendanceInvoice(who, w.ask()), who.role).rejects.toThrow(/permission/i);
    await refused(w, { clientId: other.client.id }, /client not found/i);
    await refused(w, { clientId: "" }, /client/i);
    await refused(w, { month: "October" }, /month/i);
  });

  it("a month that has not finished", async () => {
    const w = await world();
    const now = new Date();
    await refused(w, { month: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}` }, /not (yet )?finished|has not finished/i);
  });

  it("attendance that is not locked, or whose lock was released", async () => {
    const w = await world({ lock: false });
    await refused(w, {}, /not locked/i);
    await setAttendanceLockEnabled(w.admin, true);
    const lock = await lockAttendancePeriod(w.locker, { clientId: w.client.id, month: OCT });
    await createAttendanceInvoice(w.fin, w.ask()); // locked: fine
    const w2 = await world();
    const live = await db.attendancePeriodLock.findFirstOrThrow({ where: { organizationId: w2.t.org.id, releasedAt: null } });
    await unlockAttendancePeriod(w2.locker, live.id, "Corrections needed before invoicing");
    await refused(w2, {}, /not locked/i);
    expect(lock.live).toBe(true);
  });

  it("a client with no contract invoiced from attendance", async () => {
    const w = await world({ basis: false });
    await refused(w, {}, /invoiced from (locked )?attendance/i);
  });

  it("a month with no payroll period yet", async () => {
    const w = await world({ period: false });
    await refused(w, {}, /payroll period/i);
  });

  it("amounts that payroll itself would flag as unreliable (public holidays excluded while the year's list is not confirmed)", async () => {
    const w = await world();
    const p = await proposeBasis(w.admin, { contractId: w.contract.id, basis: "WORKING_DAYS", effectiveFrom: `${OCT}-01`, reason: "Agreed with the client", excludePublicHolidays: true } as never);
    await approveBasis(w.payroll, p.id);
    await refused(w, {}, /public holidays/i);
  });

  it("a contract month the payroll already billed", async () => {
    const w = await world();
    const run = await db.payrollRun.create({ data: { organizationId: w.t.org.id, periodId: w.per!.id, runNumber: 1, status: "LOCKED" } });
    await db.clientInvoice.create({
      data: {
        organizationId: w.t.org.id, clientId: w.client.id, runId: run.id, periodId: w.per!.id, source: "PAYROLL_RUN", invoiceNumber: `INV-${w.tag}`, status: "ISSUED", invoiceDate: d("2026-10-31"), dueDate: d("2026-11-30"),
        subtotal: 100, totalAmount: 100, createdBy: "Test",
        lines: { create: { contractId: w.contract.id, categoryName: "Guard", description: "Guard", headcount: 1, rate: 100, amount: 100, directCharge: 90, indirectCharge: 10, sortOrder: 0 } },
      },
    });
    await refused(w, {}, /already (been )?billed|payroll/i);
  });
});

describe("one invoice for a client and a month", () => {
  it("refuses a second, and allows a new one once the first is cancelled", async () => {
    const w = await world();
    const first = await createAttendanceInvoice(w.fin, w.ask());
    await expect(createAttendanceInvoice(w.fin, w.ask())).rejects.toThrow(/already/i);
    expect(await db.clientInvoice.count({ where: { organizationId: w.t.org.id, source: "ATTENDANCE" } })).toBe(1);
    await cancelInvoice(w.admin, first.id, "Raised in error, to be redone");
    const again = await createAttendanceInvoice(w.fin, w.ask());
    expect(again.id).not.toBe(first.id);
  });
});

describe("approval, audit and tenant", () => {
  it("with approval on it is a draft in the ledger's eyes, cannot be approved by the person who made it, and posts when someone else approves", async () => {
    const w = await world();
    await db.organization.update({ where: { id: w.t.org.id }, data: { invoiceApprovalRequired: true } });
    const admin2 = await attendanceActor(w.t.org.id, "COMPANY_ADMIN", w.tag, 2);
    const inv = await createAttendanceInvoice(w.admin, w.ask()); // an administrator makes it: only administrators approve
    expect(inv.status).toBe("DRAFT");
    expect(inv.invoiceNumber).toMatch(/^DRAFT-/);
    expect(await db.journalEntry.count({ where: { organizationId: w.t.org.id } })).toBe(0);
    await submitInvoice(w.fin2, inv.id);
    await expect(approveInvoice(w.admin, inv.id)).rejects.toThrow(/someone else|made|generated|prepared/i); // the maker may not approve, even when another person submitted it
    const done = await approveInvoice(admin2, inv.id);
    expect(done.status).toBe("ISSUED");
    expect(await db.journalEntry.count({ where: { organizationId: w.t.org.id } })).toBeGreaterThan(0);
  });

  it("is audited with ids, the month and totals, and no names of people or clients", async () => {
    const w = await world();
    const inv = await createAttendanceInvoice(w.fin, w.ask());
    const rows = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "CLIENT_INVOICE_ATTENDANCE_CREATE", entityId: inv.id } });
    expect(rows.length).toBe(1);
    const text = JSON.stringify(rows[0]);
    expect(text).toContain(OCT);
    expect(text).toContain(w.client.id);
    expect(text).not.toContain(w.client.name);
    expect(text).not.toContain(w.emp.lastName);
  });

  it("another company's invoice or lock is never used", async () => {
    const w = await world();
    const other = await world();
    await createAttendanceInvoice(other.fin, other.ask());
    const mine = await createAttendanceInvoice(w.fin, w.ask()); // the other company's invoice for the same month does not count as ours
    expect(mine.organizationId).toBe(w.t.org.id);
  });
});
