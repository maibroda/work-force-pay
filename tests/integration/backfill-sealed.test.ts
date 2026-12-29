import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { requestChange } from "@/server/services/change-requests";
import { createPaymentBatches } from "@/server/services/payments";
import { clearKeyCache, FieldKeyError, hashValue } from "@/server/services/field-keys";
import { isolatedOrg } from "../helpers";

/**
 * Sealing the numbers written before sealing existed (docs/plans/d8-backfill-script.md). Old rows are made by writing plain values straight into the columns with SQL.
 * Every number is invented.
 */
type Count = { table: string; column: string; plain: number };
type Service = {
  planSealing(orgId: string): Promise<{ counts: Count[]; key: "ready" | "not made yet" }>;
  sealCompany(orgId: string, options?: { batchSize?: number; afterRead?: () => Promise<void> }): Promise<{ sealed: Count[]; skipped: number; left: number }>;
};
const MODULE = "@/server/services/backfill-sealed"; // not built yet: a variable, so each test fails on its own instead of the whole file
const service = async (): Promise<Service> => import(/* @vite-ignore */ MODULE);

const sealed = (s: string | null | undefined) => typeof s === "string" && s.startsWith("enc:v1:");
const sql = (q: string) => db.$executeRawUnsafe(q);
const raw = async (table: string, id: string) => (await db.$queryRawUnsafe<Array<Record<string, unknown>>>(`SELECT * FROM "${table}" WHERE id = '${id}'`))[0];
const rawEmployee = async (id: string) => (await raw("Employee", id)) as Record<string, string | null>;
const keyRows = (orgId: string) => db.organizationDataKey.count({ where: { organizationId: orgId } });
const total = (counts: Count[]) => counts.reduce((n, c) => n + c.plain, 0);
const of = (counts: Count[], table: string, column: string) => counts.find((c) => c.table === table && c.column === column)?.plain ?? 0;

/** A company from before sealing: two people with plain numbers, and no company key yet. */
async function oldCompany() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const person = async (lastName: string, account: string) => {
    const e = await createEmployee(hr, { firstName: "Old", lastName, employmentDate: "2025-01-01", categoryId: t.guardId });
    await sql(`UPDATE "Employee" SET "accountNumber" = '${account}', "taxId" = 'TIN-${account.slice(-4)}', "pensionPin" = 'PEN${account}' WHERE id = '${e.id}'`);
    return e;
  };
  const a = await person("One", "0123456789");
  const b = await person("Two", "1111111112");
  return { t, hr, a, b };
}

/** The same, with a payroll record, a payment line and a change request that also hold plain numbers. */
async function oldPayrollCompany() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const fin = t.ctx("FINANCE", null, 1);
  const emp = await createEmployee(hr, { firstName: "Old", lastName: "Paid", employmentDate: "2025-01-01", categoryId: t.guardId, bankName: "GTBank", accountNumber: "0123456789", accountName: "OLD PAID", taxId: "TIN-1001", pensionPin: "PEN100200300" });
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "P", year: 2026, month: 9, startDate: new Date("2026-09-01"), endDate: new Date("2026-09-30") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "LOCKED" } });
  const rec = await db.payrollRecord.create({
    data: { organizationId: t.org.id, runId: run.id, employeeId: emp.id, employeeNumber: emp.employeeNumber, employeeName: "Old Paid", categoryName: "G", bankName: "GTBank", accountNumber: "0123456789", accountName: "OLD PAID", taxId: "TIN-1001", pensionPin: "PEN100200300", basisDays: 30, daysWorked: 30, monthlyGross: 1, earnedGross: 1, totalEarnings: 1, pensionBase: 0, employeePension: 0, employerPension: 0, taxableIncome: 1, paye: 0, totalDeductions: 0, netPay: 1, employerCost: 1, taxRuleVersion: "t", lines: [], locations: [] },
  });
  await createPaymentBatches(fin, run.id);
  const payment = await db.paymentTransaction.findFirstOrThrow({ where: { recordId: rec.id } });
  const request = await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "OLD PAID" }, "Employee opened a new account");
  // put every number back to how it was stored before sealing
  await sql(`UPDATE "Employee" SET "accountNumber" = '0123456789', "accountNumberHash" = NULL, "accountNumberLast4" = NULL, "taxId" = 'TIN-1001', "taxIdHash" = NULL, "pensionPin" = 'PEN100200300', "pensionPinHash" = NULL WHERE id = '${emp.id}'`);
  await sql(`UPDATE "PayrollRecord" SET "accountNumber" = '0123456789', "taxId" = 'TIN-1001', "pensionPin" = 'PEN100200300' WHERE id = '${rec.id}'`);
  await sql(`UPDATE "PaymentTransaction" SET "accountNumber" = '0123456789' WHERE id = '${payment.id}'`);
  await sql(`UPDATE "EmployeeChangeRequest" SET "proposed" = jsonb_set("proposed", '{accountNumber}', '"3000000002"'), "previous" = jsonb_set("previous", '{accountNumber}', '"0123456789"') WHERE id = '${request.id}'`);
  return { t, emp, rec, payment, request };
}

describe("the dry run", () => {
  it("counts what is plain and writes nothing, not even a company key", async () => {
    const { planSealing } = await service();
    const { t, a } = await oldCompany();
    const before = await rawEmployee(a.id);
    const plan = await planSealing(t.org.id);
    expect(plan.key).toBe("not made yet");
    expect([of(plan.counts, "Employee", "accountNumber"), of(plan.counts, "Employee", "taxId"), of(plan.counts, "Employee", "pensionPin")]).toEqual([2, 2, 2]);
    expect(await rawEmployee(a.id)).toEqual(before);
    expect(await keyRows(t.org.id)).toBe(0);
    expect(await db.auditLog.count({ where: { organizationId: t.org.id, action: "FIELD_BACKFILL" } })).toBe(0);
    expect(JSON.stringify(plan)).not.toMatch(/0123456789|1111111112/);
  });
});

describe("applying it", () => {
  it("seals every number in all four places, and each reads back exactly as it was", async () => {
    const { sealCompany, planSealing } = await service();
    const { t, emp, rec, payment, request } = await oldPayrollCompany();
    const changedAt = (await raw("Employee", emp.id)).updatedAt;
    const result = await sealCompany(t.org.id);
    expect(result.skipped).toBe(0);
    expect(result.left).toBe(0);
    expect(total((await planSealing(t.org.id)).counts)).toBe(0);

    const e = await rawEmployee(emp.id);
    expect([sealed(e.accountNumber), sealed(e.taxId), sealed(e.pensionPin)]).toEqual([true, true, true]);
    expect(e.accountNumberLast4).toBe("6789");
    expect(e.accountNumberHash).toBe(await hashValue(t.org.id, "BANK_ACCOUNT", "0123456789")); // so a duplicate is still found
    expect(e.taxIdHash).toBe(await hashValue(t.org.id, "TAX_ID", "TIN-1001"));
    expect(e.pensionPinHash).toBe(await hashValue(t.org.id, "PENSION_PIN", "PEN100200300"));
    expect((await raw("Employee", emp.id)).updatedAt).toEqual(changedAt);

    const r = (await raw("PayrollRecord", rec.id)) as Record<string, string>;
    const p = (await raw("PaymentTransaction", payment.id)) as Record<string, string>;
    expect([sealed(r.accountNumber), sealed(r.taxId), sealed(r.pensionPin), sealed(p.accountNumber)]).toEqual([true, true, true, true]);
    const c = (await raw("EmployeeChangeRequest", request.id)) as { proposed: Record<string, string>; previous: Record<string, string> };
    expect([sealed(c.proposed.accountNumber), sealed(c.previous.accountNumber)]).toEqual([true, true]);
    expect([c.proposed.bankName, c.proposed.accountName]).toEqual(["Zenith Bank", "OLD PAID"]); // names are left alone

    const back = await db.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect([back.accountNumber, back.taxId, back.pensionPin]).toEqual(["0123456789", "TIN-1001", "PEN100200300"]);
    expect((await db.payrollRecord.findUniqueOrThrow({ where: { id: rec.id } })).accountNumber).toBe("0123456789");
    expect((await db.paymentTransaction.findUniqueOrThrow({ where: { id: payment.id } })).accountNumber).toBe("0123456789");
    const req = await db.employeeChangeRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(req.proposed).toMatchObject({ accountNumber: "3000000002", bankName: "Zenith Bank" });
    expect(req.previous).toMatchObject({ accountNumber: "0123456789" });
  });

  it("records one audit entry with counts and no number", async () => {
    const { sealCompany } = await service();
    const { t } = await oldCompany();
    const result = await sealCompany(t.org.id);
    const entries = await db.auditLog.findMany({ where: { organizationId: t.org.id, action: "FIELD_BACKFILL" } });
    expect(entries).toHaveLength(1);
    const said = JSON.stringify({ result, entry: entries[0].newValue });
    expect(total(result.sealed)).toBe(6);
    expect(JSON.stringify(entries[0].newValue)).toContain('"plain":2');
    expect(said).not.toMatch(/0123456789|1111111112|TIN-|PEN0/);
  });

  it("run a second time, changes nothing and records nothing", async () => {
    const { sealCompany } = await service();
    const { t, a } = await oldCompany();
    await sealCompany(t.org.id);
    const once = await rawEmployee(a.id);
    const again = await sealCompany(t.org.id);
    expect(total(again.sealed)).toBe(0);
    expect(await rawEmployee(a.id)).toEqual(once);
    expect(await db.auditLog.count({ where: { organizationId: t.org.id, action: "FIELD_BACKFILL" } })).toBe(1);
  });

  it("leaves another company as it was, and a value already sealed exactly as it was", async () => {
    const { sealCompany } = await service();
    const mine = await oldCompany();
    const theirs = await oldCompany();
    await db.employee.update({ where: { id: mine.a.id }, data: { accountNumber: "2000000001" } }); // sealed by the normal route
    const already = (await rawEmployee(mine.a.id)).accountNumber;
    const untouched = await rawEmployee(theirs.a.id);
    await sealCompany(mine.t.org.id);
    expect((await rawEmployee(mine.a.id)).accountNumber).toBe(already);
    expect(await rawEmployee(theirs.a.id)).toEqual(untouched);
    expect(await keyRows(theirs.t.org.id)).toBe(0);
  });

  it("works through every row when there are more than one batch holds", async () => {
    const { sealCompany } = await service();
    const { t, a, b } = await oldCompany();
    const result = await sealCompany(t.org.id, { batchSize: 1 });
    expect(result.left).toBe(0);
    expect([sealed((await rawEmployee(a.id)).accountNumber), sealed((await rawEmployee(b.id)).accountNumber)]).toEqual([true, true]);
  });

  it("does not overwrite a number changed after it was read; the next run picks it up", async () => {
    const { sealCompany } = await service();
    const { t, a, b } = await oldCompany();
    let done = false;
    const result = await sealCompany(t.org.id, {
      afterRead: async () => {
        if (done) return;
        done = true;
        await sql(`UPDATE "Employee" SET "accountNumber" = '9999999998' WHERE id = '${a.id}'`);
      },
    });
    expect(done).toBe(true);
    expect(result.skipped).toBe(1);
    expect((await rawEmployee(a.id)).accountNumber).toBe("9999999998");
    expect(sealed((await rawEmployee(b.id)).accountNumber)).toBe(true);
    expect((await sealCompany(t.org.id)).left).toBe(0);
    expect((await db.employee.findUniqueOrThrow({ where: { id: a.id } })).accountNumber).toBe("9999999998");
  });

  it("leaves a value of spaces only as it is: not counted, and it does not stop the rest", async () => {
    const { planSealing, sealCompany } = await service();
    const { t, emp, request } = await oldPayrollCompany();
    await sql(`UPDATE "Employee" SET "taxId" = '   ' WHERE id = '${emp.id}'`);
    await sql(`UPDATE "EmployeeChangeRequest" SET "previous" = jsonb_set("previous", '{accountNumber}', '"  "') WHERE id = '${request.id}'`);
    const plan = await planSealing(t.org.id);
    expect([of(plan.counts, "Employee", "taxId"), of(plan.counts, "EmployeeChangeRequest", "previous.accountNumber")]).toEqual([0, 0]);
    const result = await sealCompany(t.org.id);
    expect(result.left).toBe(0);
    const e = await rawEmployee(emp.id);
    expect([sealed(e.accountNumber), sealed(e.pensionPin), e.taxId]).toEqual([true, true, "   "]);
    const c = (await raw("EmployeeChangeRequest", request.id)) as { proposed: Record<string, string>; previous: Record<string, string> };
    expect([sealed(c.proposed.accountNumber), c.previous.accountNumber]).toEqual([true, "  "]);
  });

  it("says which column and row did not read back, without the number, and cancels the batch", async () => {
    const { sealCompany } = await service();
    const { t, a, b } = await oldCompany();
    await sql(`CREATE OR REPLACE FUNCTION wfp_test_alter() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW."taxId" := 'ALTERED'; RETURN NEW; END $$`);
    await sql(`CREATE TRIGGER wfp_test_alter BEFORE UPDATE ON "Employee" FOR EACH ROW WHEN (OLD.id = '${b.id}') EXECUTE FUNCTION wfp_test_alter()`);
    let caught: Error | undefined;
    try {
      await sealCompany(t.org.id).catch((e: Error) => (caught = e));
    } finally {
      await sql(`DROP TRIGGER wfp_test_alter ON "Employee"`);
      await sql(`DROP FUNCTION wfp_test_alter()`);
    }
    expect(caught?.name).toBe("ReadBackError"); // the script prints this one's text; any other error's text could quote a value
    expect(caught?.message).toContain(`Employee.taxId, row ${b.id}`);
    expect(caught?.message).not.toMatch(/1111111112|TIN-|ALTERED/);
    expect([(await rawEmployee(a.id)).accountNumber, (await rawEmployee(b.id)).accountNumber]).toEqual(["0123456789", "1111111112"]);
  });

  it("cancels the whole batch when one row cannot be saved", async () => {
    const { sealCompany } = await service();
    const { t, a, b } = await oldCompany();
    await sql(`CREATE OR REPLACE FUNCTION wfp_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test refuses this row'; END $$`);
    await sql(`CREATE TRIGGER wfp_test_refuse BEFORE UPDATE ON "Employee" FOR EACH ROW WHEN (OLD.id = '${b.id}') EXECUTE FUNCTION wfp_test_refuse()`);
    try {
      await expect(sealCompany(t.org.id)).rejects.toThrow();
    } finally {
      await sql(`DROP TRIGGER wfp_test_refuse ON "Employee"`);
      await sql(`DROP FUNCTION wfp_test_refuse()`);
    }
    expect([(await rawEmployee(a.id)).accountNumber, (await rawEmployee(b.id)).accountNumber]).toEqual(["0123456789", "1111111112"]);
  });
});

describe("without the right key nothing changes", () => {
  async function withKey<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
    const was = process.env.FIELD_MASTER_KEY_V1;
    if (value === undefined) delete process.env.FIELD_MASTER_KEY_V1;
    else process.env.FIELD_MASTER_KEY_V1 = value;
    clearKeyCache();
    try {
      return await fn();
    } finally {
      process.env.FIELD_MASTER_KEY_V1 = was;
      clearKeyCache();
    }
  }

  it("with no master key, both the dry run and the run are refused", async () => {
    const { planSealing, sealCompany } = await service();
    const { t, a } = await oldCompany();
    await withKey(undefined, async () => {
      await expect(planSealing(t.org.id)).rejects.toThrow(FieldKeyError);
      await expect(sealCompany(t.org.id)).rejects.toThrow(FieldKeyError);
    });
    expect((await rawEmployee(a.id)).accountNumber).toBe("0123456789");
    expect(await keyRows(t.org.id)).toBe(0);
  });

  it("a company with no key yet is refused when the key in hand does not open the keys others already have", async () => {
    const { planSealing, sealCompany } = await service();
    await oldPayrollCompany(); // so at least one company key exists in this database
    const { t, a } = await oldCompany();
    await withKey(Buffer.alloc(32, 9).toString("base64"), async () => {
      await expect(planSealing(t.org.id)).rejects.toThrow(FieldKeyError);
      await expect(sealCompany(t.org.id)).rejects.toThrow(FieldKeyError);
    });
    expect((await rawEmployee(a.id)).accountNumber).toBe("0123456789");
    expect(await keyRows(t.org.id)).toBe(0);
  });

  it("with a different master key from the one the company's key was wrapped with, both are refused", async () => {
    const { planSealing, sealCompany } = await service();
    const { t, emp } = await oldPayrollCompany();
    await withKey(Buffer.alloc(32, 9).toString("base64"), async () => {
      await expect(planSealing(t.org.id)).rejects.toThrow(FieldKeyError);
      await expect(sealCompany(t.org.id)).rejects.toThrow(FieldKeyError);
    });
    expect((await rawEmployee(emp.id)).accountNumber).toBe("0123456789");
  });
});
