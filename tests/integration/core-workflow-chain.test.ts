import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { d, eachDay, iso } from "@/lib/dates";
import { num } from "@/lib/money";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { approveRun, createPeriod, lockRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { generateInvoices } from "@/server/services/billing";
import { clientStatement, receivablesAgeing, recordClientReceipt } from "@/server/services/receipts";
import { contractProfitability } from "@/server/services/reports";
import type { Ctx } from "@/lib/auth/context";
import { copyStatutoryRules } from "@/server/services/statutory";
import { explainVariances, isolatedOrg, uid } from "../helpers";

/**
 * CORE WORKFLOW CHAIN (the audit of 2026-12-03): one invented employee taken through the whole lifecycle with the real services, no shortcuts:
 * register -> compensation and statutory profile -> client, contract, rate and site -> deployment -> shift -> attendance -> payroll (made, approved by someone else, locked)
 * -> client invoice from the contract's rate -> a partial client payment -> the outstanding receivable -> contract profitability.
 * It checks that every figure reconciles to the same underlying records, that the refusals hold (duplicates, over-allocation, wrong roles), and that the audit trail is written.
 *
 * Steps the application does NOT yet support are listed as `it.todo` at the bottom (see docs/plans/core-workflow-audit.md); they are not asserted so that this file does not pin a missing behaviour.
 * March and April 2085 are used inside this test's own company (see world()), so no other file can collide with them. Invented data only.
 */
const YEAR = 2085;
const MONTH = 3;

/** A real user (so maker and checker are different people in the audit log) with the given role, in the given company. */
async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `chain.${role.toLowerCase()}.${tag}@chain.test`.toLowerCase(), name: `Chain ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/**
 * The whole chain runs in its OWN company, with a copy of the demo company's statutory rules. The seeded demo company is shared by every test file and they all run at the
 * same time against one database: another file's hourly or holiday-adjustment employees raise CRITICAL payroll findings there, which blocked this payroll's approval in CI
 * (found 2026-12-03). A company of its own cannot be reached by any other file.
 */
async function world() {
  const t = await isolatedOrg();
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  const tag = uid();
  const admin = await actor(t.org.id, "COMPANY_ADMIN", tag);
  const hr = await actor(t.org.id, "HR_ADMIN", tag);
  const ops = await actor(t.org.id, "OPERATIONS", tag);
  const payroll = await actor(t.org.id, "PAYROLL_ADMIN", tag);
  const fin = await actor(t.org.id, "FINANCE", tag);
  const auditor = await actor(t.org.id, "AUDITOR", tag);
  const sales = await actor(t.org.id, "SALES_REP", tag);
  const cat = { id: t.guardId };
  const pfaRow = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: `Chain PFA ${tag}`, createdBy: "Test" } }); // the application only accepts an administrator from the company's own list

  // 2. compensation: a salary structure and the contract's rate (what the client pays) for the category
  const structure = await createStructure(payroll, {
    code: `CHAIN-${tag}`,
    name: `Chain structure ${tag}`,
    effectiveFrom: `${YEAR}-01-01`,
    activate: true,
    components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
  });
  // 3. client, contract, rate, site
  const client = await createClient(admin, { name: `Chain Client ${tag}` });
  const contract = await createContract(admin, { clientId: client.id, name: `Chain Contract ${tag}`, startDate: `${YEAR}-01-01`, defaultStructureId: structure.id, operativeSharePct: 70 });
  await addContractRate(admin, { contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: 150000, effectiveFrom: `${YEAR}-01-01` });
  const beat = await createBeat(admin, { contractId: contract.id, name: `Chain Site ${tag}`, approvedStrength: 1 });
  // 1. register the employee, with the statutory profile (tax id, pension administrator and PIN, NHF choice, state of residence) and a bank account
  const emp = await createEmployee(hr, {
    firstName: "Chain",
    lastName: `Worker${tag}`,
    employmentDate: `${YEAR - 1}-06-01`,
    categoryId: cat.id,
    departmentId: undefined,
    stateOfResidence: "Lagos",
    nhfContributes: true,
    taxId: `TIN${tag}12345`,
    pfa: pfaRow.name,
    pensionPin: `PEN${tag}9876`,
    bankName: "GTBank",
    accountNumber: `71${String(Date.now()).slice(-8)}`,
    accountName: `CHAIN WORKER ${tag}`,
  });
  return { admin, hr, ops, payroll, fin, auditor, sales, tag, cat, client, contract, beat, emp };
}

describe("employee -> deployment -> attendance -> payroll -> invoice -> receipt -> profitability", () => {
  it("runs a full month and every figure reconciles to the same records", async () => {
    const w = await world();

    // the registered employee carries what was typed, under their company, with a unique employee number
    const stored = await db.employee.findUniqueOrThrow({ where: { id: w.emp.id } });
    expect(stored).toMatchObject({ organizationId: w.admin.orgId, status: "ACTIVE", stateOfResidence: "Lagos", nhfContributes: true });
    expect(stored.pfa).toBeTruthy();
    expect(stored.employeeNumber).toBeTruthy();
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, entityId: w.emp.id } })).toBeGreaterThan(0);

    // 4. deployment to the client's contract and site; 5. a day shift; 6. attendance for every day of the month (one day late, one absent)
    await deployEmployee(w.ops, { employeeId: w.emp.id, beatId: w.beat.id, startDate: `${YEAR}-03-01`, shift: "DAY" });
    const days = eachDay(d(`${YEAR}-03-01`), d(`${YEAR}-03-31`));
    const status = (i: number) => (i === 4 ? ("ABSENT" as const) : i === 9 ? ("LATE" as const) : ("PRESENT" as const));
    const saved = await recordAttendance(w.ops, days.map((dt, i) => ({ employeeId: w.emp.id, beatId: w.beat.id, date: iso(dt), status: status(i), shift: "DAY" as const })));
    expect(saved).toMatchObject({ saved: 31, errors: [] });
    expect(saved.mismatches).toHaveLength(0); // attendance at the deployed site raises no location mismatch
    const rows = await db.workRegister.findMany({ where: { organizationId: w.admin.orgId, employeeId: w.emp.id } });
    expect(rows).toHaveLength(31);
    expect(rows.every((r) => r.contractId === w.contract.id && r.clientId === w.client.id && r.beatId === w.beat.id && r.shift === "DAY")).toBe(true);

    // a duplicate for the same employee and day is the same record, not a second one
    await recordAttendance(w.ops, [{ employeeId: w.emp.id, beatId: w.beat.id, date: `${YEAR}-03-05`, status: "PRESENT", shift: "DAY" }]);
    expect(await db.workRegister.count({ where: { organizationId: w.admin.orgId, employeeId: w.emp.id } })).toBe(31);
    // and the correction was audited with who made it
    const change = await db.auditLog.findFirst({ where: { organizationId: w.admin.orgId, action: "ATTENDANCE_CHANGE" }, orderBy: { createdAt: "desc" } });
    expect(change?.newValue).toMatchObject({ status: "PRESENT" });
    expect(change?.userId).toBe(w.ops.userId);
    // back to absent for the month's figures below
    await recordAttendance(w.ops, [{ employeeId: w.emp.id, beatId: w.beat.id, date: `${YEAR}-03-05`, status: "ABSENT", shift: "DAY" }]);

    // 8. payroll: made, checked, approved by someone other than the preparer, locked
    const period = await createPeriod(w.payroll, YEAR, MONTH);
    const run = await runPayroll(w.payroll, period.id);
    const rec = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id, employeeId: w.emp.id } });
    expect(num(rec.daysWorked)).toBeLessThanOrEqual(31);
    expect(num(rec.netPay)).toBeGreaterThan(0);
    expect(num(rec.totalEarnings) - num(rec.totalDeductions)).toBeCloseTo(num(rec.netPay), 2);
    const blocking = await db.payrollValidationIssue.findMany({ where: { runId: run.id, severity: "CRITICAL", overridden: false }, select: { code: true, category: true, message: true } });
    expect(blocking).toEqual([]); // listing them (not just counting) makes a failure explain itself
    await explainVariances(w.payroll, run.id);
    await submitForApproval(w.payroll, run.id);
    await expect(approveRun(w.payroll, run.id)).rejects.toThrow(); // the preparer cannot approve their own payroll
    await approveRun(w.fin, run.id);
    await lockRun(w.fin, run.id);

    // the attendance (not a manual figure) is what drove the days: 30 or 31 scheduled less the absent days
    const alloc = await db.payrollAllocation.findMany({ where: { runId: run.id, employeeId: w.emp.id } });
    expect(alloc).toHaveLength(1);
    expect(alloc[0].contractId).toBe(w.contract.id);
    expect(num(alloc[0].days)).toBe(num(rec.daysWorked));

    // 9. the client invoice is worked out from the contract's rate and the days, not from what the employee cost
    const invoices = await generateInvoices(w.fin, run.id);
    expect(invoices).toHaveLength(1);
    const inv = invoices[0];
    expect(inv.clientId).toBe(w.client.id);
    expect(num(inv.subtotal)).toBe(num(alloc[0].clientBilling));
    expect(num(inv.subtotal)).not.toBe(num(rec.employerCost));
    const lines = await db.clientInvoiceLine.findMany({ where: { invoiceId: inv.id } });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.contractId === w.contract.id)).toBe(true); // every line traces back to the contract
    expect(lines.reduce((s, l) => s + num(l.amount), 0)).toBeCloseTo(num(inv.subtotal), 2);
    // a second invoice for the same run is refused
    await expect(generateInvoices(w.fin, run.id)).rejects.toThrow(/already exist/i);
    expect(await db.auditLog.count({ where: { organizationId: w.admin.orgId, action: "INVOICES_GENERATE", entityId: run.id } })).toBe(1);

    // 10. a partial client payment, 11. the outstanding balance, in the invoice, the statement and the ageing
    const total = num(inv.totalAmount);
    const part = Math.round(total / 2);
    await expect(recordClientReceipt(w.fin, { clientId: w.client.id, amount: part, receivedDate: iso(new Date()), reference: `CHAIN-${w.tag}`, allocations: [{ invoiceId: inv.id, cash: total + 1, wht: 0 }] })).rejects.toThrow(); // more than the balance
    await recordClientReceipt(w.fin, { clientId: w.client.id, amount: part, receivedDate: iso(new Date()), reference: `CHAIN-${w.tag}`, allocations: [{ invoiceId: inv.id, cash: part, wht: 0 }] });
    const after = await db.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.status).toBe("PARTIALLY_PAID");
    expect(num(after.amountPaid)).toBe(part);
    const outstanding = Math.round((total - part) * 100) / 100;
    const asOf = `${YEAR}-12-31`; // the period is in the future, so the statement and the ageing are read as at the end of that year
    const statement = await clientStatement(w.fin, w.client.id, asOf);
    expect(statement.closing).toBeCloseTo(outstanding, 2);
    const ageing = await receivablesAgeing(w.fin, asOf);
    const ageRow = ageing.find((r) => r.clientId === w.client.id);
    expect(ageRow?.closing).toBeCloseTo(outstanding, 2);

    // 12. contract profitability: revenue is the invoiced revenue, cost is the payroll cost attributed to the contract, and the margin follows from them
    const [p] = await contractProfitability(w.payroll, run.id, w.contract.id);
    expect(p.revenue).toBeCloseTo(num(inv.subtotal), 2);
    expect(p.cost).toBeCloseTo(num(alloc[0].grossAmount), 2);
    expect(p.grossContribution).toBeCloseTo(p.revenue - p.cost - p.otherCosts, 2);
    expect(p.grossContributionPct).toBeCloseTo((p.grossContribution / p.revenue) * 100, 1);
    expect(p.categories.reduce((s, c) => s + c.revenue, 0)).toBeCloseTo(p.revenue, 2);
  }, 180_000);

  it("refuses roles that must not do a step, and records nothing for the refusal", async () => {
    const w = await world();
    const { auditor, sales } = w;
    await expect(recordAttendance(auditor, [{ employeeId: w.emp.id, beatId: w.beat.id, date: `${YEAR}-04-02`, status: "PRESENT", shift: "DAY" }])).rejects.toThrow();
    await expect(deployEmployee(auditor, { employeeId: w.emp.id, beatId: w.beat.id, startDate: `${YEAR}-04-01` })).rejects.toThrow();
    await expect(recordClientReceipt(sales, { clientId: w.client.id, amount: 100, receivedDate: iso(new Date()), allocations: [] })).rejects.toThrow();
    expect(await db.workRegister.count({ where: { employeeId: w.emp.id } })).toBe(0);
    expect(await db.clientReceipt.count({ where: { clientId: w.client.id } })).toBe(0);
  }, 60_000);

  it("will not deploy an employee who has left, and will not take attendance for a site they are not deployed to without flagging it", async () => {
    const w = await world();
    const other = await createBeat(w.admin, { contractId: w.contract.id, name: `Other Site ${w.tag}`, approvedStrength: 1 });
    await deployEmployee(w.ops, { employeeId: w.emp.id, beatId: w.beat.id, startDate: `${YEAR}-04-01` });
    const r = await recordAttendance(w.ops, [{ employeeId: w.emp.id, beatId: other.id, date: `${YEAR}-04-02`, status: "PRESENT", shift: "DAY" }]);
    expect(r.mismatches).toHaveLength(1);
    await db.employee.update({ where: { id: w.emp.id }, data: { status: "TERMINATED" } });
    await expect(deployEmployee(w.ops, { employeeId: w.emp.id, beatId: other.id, startDate: `${YEAR}-04-10` })).rejects.toThrow(/exited/i);
  }, 60_000);

  // ── Steps the audit found the application does not support yet (docs/plans/core-workflow-audit.md). Not asserted: they wait for the founder's decisions.
  it.todo("attendance has a verify-and-approve step, and only approved attendance feeds payroll (today every recorded row feeds payroll; only an unresolved location mismatch raises a payroll finding)");
  it.todo("a correction to attendance keeps the original record (today the row is overwritten and the audit entry holds only the old status and site)");
  it.todo("attendance records a clock-in and clock-out time and the scheduled hours beside the actual ones (today hours default to 12 for a present day)");
  it.todo("a shift is its own record (name, start and end time, pattern) and a roster is generated ahead for a week or month (today the shift is DAY, NIGHT or FULL and the roster page is a read-only grid of what was recorded)");
  it.todo("a deployment or roster entry on a day the employee is on approved leave is flagged before it is saved");
  it.todo("contract profitability can be filtered by month, year and site, compared across months and flags unprofitable contracts (today it is one payroll run at a time)");
  it.todo("profitability shows invoiced revenue, recognised revenue and cash collected as three separate figures");
});
