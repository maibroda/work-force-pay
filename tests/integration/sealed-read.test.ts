import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { eachDay, iso, monthEnd, monthStart } from "@/lib/dates";
import { mask } from "@/lib/payslip-pdf";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { clearKeyCache, FieldKeyError } from "@/server/services/field-keys";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { exportPaymentFile, paymentFilePreview } from "@/server/services/payment-file";
import { createPaymentBatches } from "@/server/services/payments";
import { createPeriod, getPayslip, runPayroll } from "@/server/services/payroll";
import { ctxFor, isolatedOrg, uid } from "../helpers";

/**
 * D8-5 (docs/plans/d8-foundation.md): bank, tax and pension numbers that are SEALED in the database are opened wherever they are read, so payroll, the payment file and the payslip behave exactly as
 * they do with plain numbers; and a sealed value that cannot be opened stops the request instead of showing blank or sealed text. Every write now seals (tests/integration/sealed-write.test.ts), so a
 * row from BEFORE sealing is simulated here by writing the plain number straight into the table with SQL. Every number is invented.
 */
const ACCT = "0123456789";
const TIN = "TIN-90210";
const PIN = "PEN100000099";

const sealed = (s: string | null | undefined) => typeof s === "string" && s.startsWith("enc:v1:");
const rawColumn = async (table: string, column: string, id: string) => (await db.$queryRawUnsafe<Array<Record<string, string | null>>>(`SELECT "${column}" AS v FROM "${table}" WHERE id = '${id}'`))[0].v;

/** A row from before sealing existed: the plain number, written straight into the table. */
async function putPlain(table: string, column: string, id: string, value: string) {
  await db.$executeRawUnsafe(`UPDATE "${table}" SET "${column}" = '${value}' WHERE id = '${id}'`);
}
async function putPlainEmployee(id: string, v: { accountNumber?: string; taxId?: string; pensionPin?: string }) {
  for (const [c, x] of Object.entries(v)) if (x) await putPlain("Employee", c, id, x);
}

async function withoutMasterKey<T>(fn: () => Promise<T>): Promise<T> {
  const was = { v1: process.env.FIELD_MASTER_KEY_V1, cur: process.env.FIELD_MASTER_KEY_CURRENT };
  delete process.env.FIELD_MASTER_KEY_V1;
  delete process.env.FIELD_MASTER_KEY_CURRENT;
  clearKeyCache();
  try {
    return await fn();
  } finally {
    process.env.FIELD_MASTER_KEY_V1 = was.v1;
    if (was.cur === undefined) delete process.env.FIELD_MASTER_KEY_CURRENT;
    else process.env.FIELD_MASTER_KEY_CURRENT = was.cur;
    clearKeyCache();
  }
}

async function oneEmployee() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const emp = await createEmployee(hr, { firstName: "Sealed", lastName: "One", employmentDate: "2025-01-01", categoryId: t.guardId, bankName: "GTBank", accountNumber: ACCT, accountName: "SEALED ONE", taxId: TIN, pensionPin: PIN });
  return { t, hr, emp };
}

describe("reading sealed numbers from the employee record", () => {
  it("gives back the real numbers from a top-level read, a list, a nested include and a nested select, while the database holds only sealed text", async () => {
    const { t, emp } = await oneEmployee();
    for (const c of ["accountNumber", "taxId", "pensionPin"]) expect(sealed(await rawColumn("Employee", c, emp.id)), `${c} is sealed in the database`).toBe(true);
    expect(JSON.stringify(await db.$queryRawUnsafe(`SELECT * FROM "Employee" WHERE id = '${emp.id}'`))).not.toContain(ACCT);

    const one = await db.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect([one.accountNumber, one.taxId, one.pensionPin]).toEqual([ACCT, TIN, PIN]);
    const many = await db.employee.findMany({ where: { organizationId: t.org.id } });
    expect(many.map((e) => e.accountNumber)).toEqual([ACCT]);

    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "P", year: 2026, month: 7, startDate: new Date("2026-07-01"), endDate: new Date("2026-07-31") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1 } });
    await db.payrollRecord.create({ data: { organizationId: t.org.id, runId: run.id, employeeId: emp.id, employeeNumber: emp.employeeNumber, employeeName: "Sealed One", categoryName: "G", basisDays: 30, daysWorked: 30, monthlyGross: 1, earnedGross: 1, totalEarnings: 1, pensionBase: 0, employeePension: 0, employerPension: 0, taxableIncome: 1, paye: 0, totalDeductions: 0, netPay: 1, employerCost: 1, taxRuleVersion: "t", lines: [], locations: [] } });
    const nested = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id }, include: { employee: true } });
    expect(nested.employee.accountNumber).toBe(ACCT);
    const nestedSelect = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id }, select: { employee: { select: { accountNumber: true } } } });
    expect(nestedSelect).toEqual({ employee: { accountNumber: ACCT } }); // opened, and nothing the hook added is left in what the caller sees
  });

  it("opens a value selected on its own, without its row id or company, and shows the caller only what they asked for", async () => {
    const { t, emp } = await oneEmployee();
    const r = await db.employee.findUniqueOrThrow({ where: { id: emp.id }, select: { accountNumber: true } });
    expect(r).toEqual({ accountNumber: ACCT });
    expect((await db.employee.findMany({ where: { organizationId: t.org.id }, select: { firstName: true, accountNumber: true } }))[0]).toEqual({ firstName: "Sealed", accountNumber: ACCT });
  });

  it("leaves an old, unsealed number exactly as it is", async () => {
    const { emp } = await oneEmployee();
    await putPlainEmployee(emp.id, { accountNumber: ACCT, taxId: TIN, pensionPin: PIN });
    const e = await db.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect([e.accountNumber, e.taxId, e.pensionPin]).toEqual([ACCT, TIN, PIN]);
    expect(sealed(await rawColumn("Employee", "accountNumber", emp.id))).toBe(false);
  });
});

describe("a sealed value that cannot be opened stops the request", () => {
  it("is refused when the master key is missing, while plain values still read without any key", async () => {
    const a = await oneEmployee();
    const b = await oneEmployee();
    await putPlainEmployee(a.emp.id, { accountNumber: ACCT, taxId: TIN, pensionPin: PIN }); // a is a row from before sealing; b is sealed
    await withoutMasterKey(async () => {
      expect((await db.employee.findUniqueOrThrow({ where: { id: a.emp.id } })).accountNumber).toBe(ACCT); // nothing sealed: no key needed
      await expect(db.employee.findUniqueOrThrow({ where: { id: b.emp.id } })).rejects.toThrow(FieldKeyError);
      await expect(db.employee.findMany({ where: { organizationId: b.t.org.id }, select: { accountNumber: true } })).rejects.toThrow(FieldKeyError);
    });
  });

  it("is refused when the sealed text was changed, moved to another row or moved to another company", async () => {
    const a = await oneEmployee();
    const b = await oneEmployee();
    const c = await oneEmployee();
    const aSealed = (await rawColumn("Employee", "accountNumber", a.emp.id))!;
    const cSealed = (await rawColumn("Employee", "accountNumber", c.emp.id))!;
    // changed by one character
    const parts = aSealed.split(":");
    const ct = Buffer.from(parts[5], "base64url");
    ct[0] ^= 1;
    parts[5] = ct.toString("base64url");
    await db.$executeRawUnsafe(`UPDATE "Employee" SET "accountNumber" = '${parts.join(":")}' WHERE id = '${a.emp.id}'`);
    await expect(db.employee.findUniqueOrThrow({ where: { id: a.emp.id } })).rejects.toThrow(FieldKeyError);
    // a sealed value copied from one company's employee onto another company's employee
    await db.$executeRawUnsafe(`UPDATE "Employee" SET "accountNumber" = '${cSealed}' WHERE id = '${b.emp.id}'`);
    await expect(db.employee.findUniqueOrThrow({ where: { id: b.emp.id } })).rejects.toThrow(FieldKeyError);
    // a sealed value copied between two employees of the SAME company
    const d = await createEmployee(a.hr, { firstName: "Sealed", lastName: "Two", employmentDate: "2025-01-01", categoryId: a.t.guardId, accountNumber: "9999999999" });
    await db.$executeRawUnsafe(`UPDATE "Employee" SET "accountNumber" = '${cSealed.replace(/'/g, "")}' WHERE id = '${d.id}'`);
    await expect(db.employee.findUniqueOrThrow({ where: { id: d.id } })).rejects.toThrow(FieldKeyError);
    expect(aSealed.startsWith("enc:v1:")).toBe(true);
  });
});

describe("payroll, the payment file and the payslip with sealed numbers", () => {
  it("runs a real payroll for an employee whose details are sealed: the record carries the real number and no bank problem is raised", async () => {
    const admin = await ctxFor("COMPANY_ADMIN");
    const ops = await ctxFor("OPERATIONS");
    const payroll = await ctxFor("PAYROLL_ADMIN");
    const tag = uid();
    const [year, month] = [2033, 3];
    const from = iso(monthStart(year, month));
    const pct = (arr: number[]) => DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: arr[i], taxable: true, pensionable: c.pensionable }));
    const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: admin.orgId, name: `Sealed PFA ${tag}`, createdBy: "Test" } });
    const client = await createClient(admin, { name: `Sealed Client ${tag}` });
    const structure = await createStructure(admin, { code: `SR-${tag}`, name: `SR Structure ${tag}`, effectiveFrom: from, activate: true, components: pct([10, 14, 15, 5, 15, 20, 2.5, 5, 13.5]) });
    const contract = await createContract(admin, { clientId: client.id, name: `SR Contract ${tag}`, startDate: from, defaultStructureId: structure.id, operativeSharePct: 70, businessLine: "GUARDING" });
    const cat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: admin.orgId, code: "GUARD" } });
    await addContractRate(admin, { contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: 120000, effectiveFrom: from });
    const beat = await createBeat(admin, { contractId: contract.id, name: `SR Site ${tag}`, approvedStrength: 2 });
    const stamp = String(Date.now()).slice(-7);
    const hire = async (label: string, account: string) => {
      const emp = await createEmployee(admin, { firstName: "SealRun", lastName: `${label}${tag}`, employmentDate: from, categoryId: cat.id, bankName: "GTBank", accountNumber: account, accountName: `SEALRUN ${label.toUpperCase()}${tag}`, taxId: `TIN-${stamp}${label.length}`, pensionPin: `PEN${stamp}${label.length}`, pfa: pfa.name });
      await deployEmployee(ops, { employeeId: emp.id, beatId: beat.id, startDate: from });
      await recordAttendance(ops, eachDay(monthStart(year, month), monthEnd(year, month)).map((dt) => ({ employeeId: emp.id, beatId: beat.id, date: iso(dt), status: "PRESENT" as const })));
      return emp;
    };
    const plainAcct = `71${stamp}1`;
    const sealedAcct = `72${stamp}2`;
    const plainEmp = await hire("Plain", plainAcct);
    const sealedEmp = await hire("Sealed", sealedAcct);
    await putPlainEmployee(plainEmp.id, { accountNumber: plainAcct }); // the first is a row from before sealing, the second was sealed when it was written
    expect(sealed(await rawColumn("Employee", "accountNumber", sealedEmp.id))).toBe(true);
    expect(sealed(await rawColumn("Employee", "accountNumber", plainEmp.id))).toBe(false);

    const period = await createPeriod(payroll, year, month);
    const run = await runPayroll(payroll, period.id);
    const recs = await db.payrollRecord.findMany({ where: { runId: run.id, employeeId: { in: [plainEmp.id, sealedEmp.id] } } });
    const byEmp = new Map(recs.map((r) => [r.employeeId, r]));
    expect(byEmp.get(sealedEmp.id)!.accountNumber).toBe(sealedAcct); // the real number, not sealed text
    expect(byEmp.get(sealedEmp.id)!.taxId).toBe(`TIN-${stamp}${"Sealed".length}`);
    expect(byEmp.get(plainEmp.id)!.accountNumber).toBe(plainAcct);
    // the number passes the ten-digit check, so nothing blocks approval on its account
    const issues = await db.payrollValidationIssue.findMany({ where: { runId: run.id, employeeId: sealedEmp.id, category: "BANK" } });
    expect(issues.filter((i) => i.code === "BANK_INVALID" || i.code === "BANK_MISSING")).toEqual([]);
  });

  it("makes the same bank file, and shows the same payslip, from sealed snapshots as from the plain ones of before sealing", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN", null, 1);
    const fin = t.ctx("FINANCE", null, 1);
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "October 2026", year: 2026, month: 10, startDate: new Date("2026-10-01"), endDate: new Date("2026-10-31") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "LOCKED" } });
    const staff = [
      { bank: "GTBank", account: "0123456789", net: 95200.5 },
      { bank: "Zenith Bank Plc", account: "2000000001", net: 120000 },
    ];
    const recIds: string[] = [];
    for (let i = 0; i < staff.length; i++) {
      const e = await createEmployee(hr, { firstName: "Staff", lastName: `Number${i + 1}`, employmentDate: "2025-01-01", categoryId: t.guardId });
      const r = await db.payrollRecord.create({
        data: { organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `Staff Number${i + 1}`, categoryName: "Security Guard", bankName: staff[i].bank, accountNumber: staff[i].account, accountName: `STAFF NUMBER${i + 1}`, basisDays: 30, daysWorked: 30, monthlyGross: staff[i].net, earnedGross: staff[i].net, totalEarnings: staff[i].net, pensionBase: 0, employeePension: 0, employerPension: 0, taxableIncome: staff[i].net, paye: 0, totalDeductions: 0, netPay: staff[i].net, employerCost: staff[i].net, taxRuleVersion: "test", lines: [], locations: [] },
      });
      recIds.push(r.id);
    }
    await createPaymentBatches(fin, run.id);
    const read = async (buf: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as never);
      const ws = wb.worksheets[0];
      return [2, 3].map((i) => (ws.getRow(i).values as unknown[]).slice(1)).sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    };
    // everything above was written through the hook, so every copy of every number is sealed
    expect(sealed(await rawColumn("PayrollRecord", "accountNumber", recIds[0]))).toBe(true);
    const txnId = (await db.paymentTransaction.findFirstOrThrow({ where: { batch: { runId: run.id } } })).id;
    expect(sealed(await rawColumn("PaymentTransaction", "accountNumber", txnId))).toBe(true);
    const sealedFile = await exportPaymentFile(fin, run.id);
    const sealedRows = await read(sealedFile.buffer);
    const sealedSlip = await getPayslip(fin, recIds[0]);

    // the same run as it would be held from BEFORE sealing: plain numbers straight in the tables. Nothing the bank file or the payslip shows may differ.
    for (const r of await db.payrollRecord.findMany({ where: { runId: run.id }, select: { id: true, accountNumber: true } })) await putPlain("PayrollRecord", "accountNumber", r.id, r.accountNumber!);
    for (const x of await db.paymentTransaction.findMany({ where: { batch: { runId: run.id } }, select: { id: true, accountNumber: true } })) await putPlain("PaymentTransaction", "accountNumber", x.id, x.accountNumber!);
    expect(sealed(await rawColumn("PayrollRecord", "accountNumber", recIds[0]))).toBe(false);
    const plainRows = await read((await exportPaymentFile(fin, run.id)).buffer);
    const plainSlip = await getPayslip(fin, recIds[0]);

    const preview = await paymentFilePreview(fin, run.id);
    expect(preview.problems).toEqual([]); // sealed text would have been "not a valid account number"
    expect(sealedRows).toEqual(plainRows);
    expect(sealedRows.map((r) => r[1]).sort()).toEqual(["0123456789", "2000000001"]);
    expect(sealedSlip!.accountNumber).toBe(plainSlip!.accountNumber);
    expect(sealedSlip!.accountNumber).toBe("0123456789");
    expect(mask(sealedSlip!.accountNumber)).toBe("******6789"); // what the payslip prints: the last four only
  });
});

describe("reading many sealed rows", () => {
  it("seals, and then opens, a payroll's worth of snapshots in a reasonable time", async () => {
    const t = await isolatedOrg();
    const N = 3000;
    await db.employee.createMany({ data: Array.from({ length: N }, (_, i) => ({ id: `bulkemp_${t.org.id}_${i}`, organizationId: t.org.id, employeeNumber: `B${i}`, firstName: "Bulk", lastName: `R${i}`, employmentDate: new Date("2025-01-01"), categoryId: t.guardId })) });
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "P", year: 2026, month: 8, startDate: new Date("2026-08-01"), endDate: new Date("2026-08-31") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1 } });
    const rows = [];
    for (let i = 0; i < N; i++)
      rows.push({ organizationId: t.org.id, runId: run.id, employeeId: `bulkemp_${t.org.id}_${i}`, employeeNumber: `B${i}`, employeeName: "Bulk", categoryName: "G", accountNumber: String(1000000000 + i), basisDays: 30, daysWorked: 30, monthlyGross: 1, earnedGross: 1, totalEarnings: 1, pensionBase: 0, employeePension: 0, employerPension: 0, taxableIncome: 1, paye: 0, totalDeductions: 0, netPay: 1, employerCost: 1, taxRuleVersion: "t", lines: [], locations: [] });
    const wrote = Date.now();
    await db.payrollRecord.createMany({ data: rows }); // the hook seals each of the 3,000 numbers
    const writeSeconds = (Date.now() - wrote) / 1000;
    expect(writeSeconds, `sealing 3,000 numbers on write took ${writeSeconds.toFixed(2)} s`).toBeLessThan(10);
    expect((await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "PayrollRecord" WHERE "runId" = '${run.id}' AND "accountNumber" LIKE 'enc:v1:%'`))[0].n).toBe(BigInt(N));
    const started = Date.now();
    const got = await db.payrollRecord.findMany({ where: { runId: run.id }, orderBy: { employeeNumber: "asc" } });
    const seconds = (Date.now() - started) / 1000;
    expect(got).toHaveLength(N);
    expect(got.every((r) => /^\d{10}$/.test(r.accountNumber ?? ""))).toBe(true);
    expect(got.map((r) => r.accountNumber).sort()).toEqual(Array.from({ length: N }, (_, i) => String(1000000000 + i)).sort());
    expect(seconds, `3,000 sealed rows took ${seconds.toFixed(2)} s`).toBeLessThan(10);
  }, 300_000);
});
