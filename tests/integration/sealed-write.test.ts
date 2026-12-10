import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee, listEmployees } from "@/server/services/employees";
import { approveChange, listChanges, requestChange } from "@/server/services/change-requests";
import { clearKeyCache, FieldKeyError } from "@/server/services/field-keys";
import { createPaymentBatches } from "@/server/services/payments";
import { isolatedOrg } from "../helpers";

/**
 * D8: every write seals bank, tax and pension numbers, so no write path can leave one in the database as plain text; the keyed hash and the last four are kept beside an employee's numbers;
 * a duplicate is found by hash; and a number that cannot be sealed stops the write. Every number is invented.
 */
const ACCT = "0123456789";
const sealed = (s: string | null | undefined) => typeof s === "string" && s.startsWith("enc:v1:");
const raw = async (table: string, id: string) => (await db.$queryRawUnsafe<Array<Record<string, string | null>>>(`SELECT * FROM "${table}" WHERE id = '${id}'`))[0];

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const emp = await createEmployee(hr, { firstName: "Write", lastName: "One", employmentDate: "2025-01-01", categoryId: t.guardId, bankName: "GTBank", accountNumber: ACCT, accountName: "WRITE ONE", taxId: "TIN-1001", pensionPin: "PEN100200300" });
  return { t, hr, emp };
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

describe("creating and changing an employee", () => {
  it("stores the numbers sealed, with the keyed hash and the last four beside them, and shows them back plain", async () => {
    const { emp } = await world();
    const r = await raw("Employee", emp.id);
    expect(sealed(r.accountNumber) && sealed(r.taxId) && sealed(r.pensionPin)).toBe(true);
    expect(JSON.stringify(r)).not.toContain(ACCT);
    expect(r.accountNumberHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.accountNumberLast4).toBe("6789");
    expect(r.taxIdHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.pensionPinHash).toMatch(/^[0-9a-f]{64}$/);
    const back = await db.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect([back.accountNumber, back.taxId, back.pensionPin]).toEqual([ACCT, "TIN-1001", "PEN100200300"]);
  });

  it("the same number in two companies is sealed differently and hashed differently", async () => {
    const a = await world();
    const b = await world();
    const ra = await raw("Employee", a.emp.id);
    const rb = await raw("Employee", b.emp.id);
    expect(ra.accountNumber).not.toBe(rb.accountNumber);
    expect(ra.accountNumberHash).not.toBe(rb.accountNumberHash);
  });

  it("an update seals the new number against the same row, and clearing it clears the hash and last four", async () => {
    const { emp } = await world();
    // (the employee form sends bank details through a change request when the policy says so; this is the write underneath it)
    await db.employee.update({ where: { id: emp.id }, data: { accountNumber: "2000000001", taxId: null } });
    const r = await raw("Employee", emp.id);
    expect(sealed(r.accountNumber)).toBe(true);
    expect(r.accountNumberLast4).toBe("0001");
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp.id } })).accountNumber).toBe("2000000001");
    expect(r.taxId).toBeNull(); // cleared, with its hash
    expect(r.taxIdHash).toBeNull();
    await db.employee.update({ where: { id: emp.id }, data: { accountNumber: null } });
    const c = await raw("Employee", emp.id);
    expect([c.accountNumber, c.accountNumberHash, c.accountNumberLast4]).toEqual([null, null, null]);
  });

  it("an approved bank change is sealed too", async () => {
    const { t, hr, emp } = await world();
    const fin = t.ctx("FINANCE", null, 1);
    const req = await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "WRITE ONE" }, "Employee opened a new account");
    await approveChange(fin, req.id, "Confirmed with the employee");
    const r = await raw("Employee", emp.id);
    expect(sealed(r.accountNumber)).toBe(true);
    expect(r.accountNumberLast4).toBe("0002");
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp.id } })).accountNumber).toBe("3000000002");
  });
});

describe("finding a duplicate and searching, now that numbers are sealed", () => {
  it("refuses an approval onto a number another employee holds, whether that number is sealed or from before sealing", async () => {
    const { t, hr, emp } = await world();
    const fin = t.ctx("FINANCE", null, 1);
    const other = await createEmployee(hr, { firstName: "Write", lastName: "Two", employmentDate: "2025-01-01", categoryId: t.guardId, bankName: "GTBank", accountNumber: "4000000003", accountName: "WRITE TWO" });
    const r1 = await requestChange(hr, emp.id, "BANK", { bankName: "GTBank", accountNumber: "4000000003", accountName: "WRITE ONE" }, "Employee opened a new account");
    await expect(approveChange(fin, r1.id, "ok")).rejects.toThrow(/already on/); // the other holds it sealed: found by hash
    await db.employeeChangeRequest.update({ where: { id: r1.id }, data: { status: "CANCELLED" } });
    // a row from before sealing holds the number plain
    await db.$executeRawUnsafe(`UPDATE "Employee" SET "accountNumber" = '5000000004', "accountNumberHash" = NULL, "accountNumberLast4" = NULL WHERE id = '${other.id}'`);
    const r2 = await requestChange(hr, emp.id, "BANK", { bankName: "GTBank", accountNumber: "5000000004", accountName: "WRITE ONE" }, "Employee opened a new account");
    await expect(approveChange(fin, r2.id, "ok")).rejects.toThrow(/already on/);
  });

  it("the employee list finds a person by their full account number or its last four, and by no other part of a sealed number", async () => {
    const { t, hr, emp } = await world();
    const names = async (q: string) => (await listEmployees(hr, { q })).rows.map((e) => e.id);
    expect(await names(ACCT)).toEqual([emp.id]);
    expect(await names("6789")).toEqual([emp.id]);
    expect(await names("2345")).toEqual([]); // a piece from the middle of a sealed number is not searchable
    expect(await names("9999999999")).toEqual([]);
    expect(t.org.id).toBeTruthy();
  });
});

describe("payroll copies of a number", () => {
  it("a payment batch seals the number on every payment line, bound to that line", async () => {
    const { t, emp } = await world();
    const fin = t.ctx("FINANCE", null, 1);
    const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "P", year: 2026, month: 9, startDate: new Date("2026-09-01"), endDate: new Date("2026-09-30") } });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "LOCKED" } });
    const rec = await db.payrollRecord.create({
      data: { organizationId: t.org.id, runId: run.id, employeeId: emp.id, employeeNumber: emp.employeeNumber, employeeName: "Write One", categoryName: "G", bankName: "GTBank", accountNumber: ACCT, accountName: "WRITE ONE", taxId: "TIN-1001", basisDays: 30, daysWorked: 30, monthlyGross: 1, earnedGross: 1, totalEarnings: 1, pensionBase: 0, employeePension: 0, employerPension: 0, taxableIncome: 1, paye: 0, totalDeductions: 0, netPay: 1, employerCost: 1, taxRuleVersion: "t", lines: [], locations: [] },
    });
    await createPaymentBatches(fin, run.id);
    const tx = await db.paymentTransaction.findFirstOrThrow({ where: { recordId: rec.id } });
    const rr = await raw("PayrollRecord", rec.id);
    const rt = await raw("PaymentTransaction", tx.id);
    expect(sealed(rr.accountNumber) && sealed(rr.taxId) && sealed(rt.accountNumber)).toBe(true);
    expect(rr.accountNumber).not.toBe(rt.accountNumber); // each copy is bound to its own row
    expect([tx.accountNumber, (await db.payrollRecord.findUniqueOrThrow({ where: { id: rec.id } })).accountNumber]).toEqual([ACCT, ACCT]);
  });

  it("scan: after every write path above, no number in these tables of this company is plain", async () => {
    const { t, emp } = await world();
    await db.employee.update({ where: { id: emp.id }, data: { accountNumber: "6000000005", taxId: "TIN-2", pensionPin: "PEN9" } });
    for (const [table, cols] of [["Employee", ["accountNumber", "taxId", "pensionPin"]], ["PayrollRecord", ["accountNumber", "taxId", "pensionPin"]], ["PaymentTransaction", ["accountNumber"]]] as const)
      for (const col of cols) {
        const plain = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "${table}" WHERE "organizationId" = '${t.org.id}' AND "${col}" IS NOT NULL AND "${col}" NOT LIKE 'enc:v1:%'`);
        expect(plain[0].n, `${table}.${col}`).toBe(0n);
      }
  });
});

describe("a number that cannot be sealed is never written plain", () => {
  it("with the master key missing, a write that carries a number is refused and no row is left behind", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN", null, 1);
    await withoutMasterKey(async () => {
      await expect(createEmployee(hr, { firstName: "No", lastName: "Key", employmentDate: "2025-01-01", categoryId: t.guardId, accountNumber: ACCT })).rejects.toThrow(FieldKeyError);
    });
    expect(await db.employee.count({ where: { organizationId: t.org.id, lastName: "Key" } })).toBe(0);
  });

  it("with the master key missing, a write that carries no number still works", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN", null, 1);
    await withoutMasterKey(async () => {
      const e = await createEmployee(hr, { firstName: "No", lastName: "Number", employmentDate: "2025-01-01", categoryId: t.guardId });
      expect(e.id).toBeTruthy();
    });
  });

  it("will not write a value that is already sealed, and will not set a number on many rows at once", async () => {
    const { t, emp } = await world();
    const stored = (await raw("Employee", emp.id)).accountNumber!;
    await expect(db.employee.update({ where: { id: emp.id }, data: { accountNumber: stored } })).rejects.toThrow(/already sealed/);
    await expect(db.employee.updateMany({ where: { organizationId: t.org.id }, data: { accountNumber: ACCT } })).rejects.toThrow(/one at a time/);
  });
});

describe("a change request holds the old and the new number sealed", () => {
  const json = async (id: string, col: "proposed" | "previous", key: string) => (await db.$queryRawUnsafe<Array<{ v: string | null }>>(`SELECT "${col}"->>'${key}' AS v FROM "EmployeeChangeRequest" WHERE id = '${id}'`))[0].v;

  it("seals the proposed and the previous account number, tax ID and pension PIN, and leaves names of banks and accounts as they are", async () => {
    const { t, hr, emp } = await world();
    const pfa = await db.pensionFundAdministrator.create({ data: { organizationId: t.org.id, name: "Sealed Test PFA", createdBy: "Test" } });
    const bank = await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "WRITE ONE" }, "Employee opened a new account");
    expect(sealed(await json(bank.id, "proposed", "accountNumber"))).toBe(true);
    expect(sealed(await json(bank.id, "previous", "accountNumber"))).toBe(true);
    expect(await json(bank.id, "proposed", "bankName")).toBe("Zenith Bank");
    expect(await json(bank.id, "proposed", "accountName")).toBe("WRITE ONE");
    const text = JSON.stringify(await raw("EmployeeChangeRequest", bank.id));
    expect(text).not.toContain("3000000002");
    expect(text).not.toContain(ACCT);
    const tax = await requestChange(hr, emp.id, "TAX", { taxId: "TIN-7777" }, "Corrected tax number");
    expect(sealed(await json(tax.id, "proposed", "taxId")) && sealed(await json(tax.id, "previous", "taxId"))).toBe(true);
    const pen = await requestChange(hr, emp.id, "PENSION", { pensionPin: "PEN999888777", pfa: pfa.name }, "Corrected pension PIN");
    expect(sealed(await json(pen.id, "proposed", "pensionPin")) && sealed(await json(pen.id, "previous", "pensionPin"))).toBe(true);
  });

  it("shows the approver the real numbers, and approval still works end to end", async () => {
    const { t, hr, emp } = await world();
    const fin = t.ctx("FINANCE", null, 1);
    const req = await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "WRITE ONE" }, "Employee opened a new account");
    const listed = (await listChanges(fin, { employeeId: emp.id })).find((r) => r.id === req.id)!;
    expect(listed.proposed).toMatchObject({ accountNumber: "3000000002", bankName: "Zenith Bank" });
    expect(listed.previous).toMatchObject({ accountNumber: ACCT });
    await approveChange(fin, req.id, "Confirmed with the employee");
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp.id } })).accountNumber).toBe("3000000002");
  });

  it("a request made before sealing (plain numbers in its values) is still read and can still be approved", async () => {
    const { t, hr, emp } = await world();
    const fin = t.ctx("FINANCE", null, 1);
    const req = await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "WRITE ONE" }, "Employee opened a new account");
    await db.$executeRawUnsafe(`UPDATE "EmployeeChangeRequest" SET "proposed" = jsonb_set("proposed", '{accountNumber}', '"3000000002"'), "previous" = jsonb_set("previous", '{accountNumber}', '"${ACCT}"') WHERE id = '${req.id}'`);
    expect(sealed(await json(req.id, "proposed", "accountNumber"))).toBe(false);
    const listed = (await listChanges(fin, { employeeId: emp.id })).find((r) => r.id === req.id)!;
    expect(listed.proposed).toMatchObject({ accountNumber: "3000000002" });
    await approveChange(fin, req.id, "ok");
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp.id } })).accountNumber).toBe("3000000002");
  });

  it("scan: no number held in a change request of this company is plain", async () => {
    const { t, hr, emp } = await world();
    await requestChange(hr, emp.id, "BANK", { bankName: "Zenith Bank", accountNumber: "3000000002", accountName: "WRITE ONE" }, "Employee opened a new account");
    await requestChange(hr, emp.id, "TAX", { taxId: "TIN-7777" }, "Corrected tax number");
    for (const col of ["proposed", "previous"])
      for (const key of ["accountNumber", "taxId", "pensionPin"]) {
        const plain = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "EmployeeChangeRequest" WHERE "organizationId" = '${t.org.id}' AND coalesce("${col}"->>'${key}', '') <> '' AND "${col}"->>'${key}' NOT LIKE 'enc:v1:%'`);
        expect(plain[0].n, `${col}.${key}`).toBe(0n);
      }
  });
});

describe("nothing can bypass the hook", () => {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) ? [path.join(dir, d.name)] : []));

  it("the only database client in the application is the one with the hook, and no raw SQL writes these columns", () => {
    const src = path.join(process.cwd(), "src");
    const bad: string[] = [];
    for (const f of files(src)) {
      const text = fs.readFileSync(f, "utf8");
      const rel = path.relative(process.cwd(), f).replace(/\\/g, "/");
      if (/new PrismaClient\(/.test(text) && rel !== "src/lib/db.ts") bad.push(`${rel}: builds its own database client`);
      if (/\$(execute|query)Raw(Unsafe)?/.test(text) && /(accountNumber|taxId|pensionPin)/.test(text)) bad.push(`${rel}: raw SQL in a file that handles these columns`);
    }
    expect(bad).toEqual([]);
  });
});
