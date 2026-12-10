import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { buildRelations, openResult, planFor, SEALED_COLUMNS, SealedReadError, type Opener } from "@/lib/sealed-read";

/**
 * D8-5: the logic of the hook that opens sealed bank, tax and pension numbers wherever they are read. No database: a fake opener stands in for the key service, and every value is invented.
 */
const rel = buildRelations(Prisma.dmmf.datamodel.models);
const fake: Opener = async (orgId, place, stored) => `OPEN(${orgId}|${place.table}.${place.column}|${place.rowId}|${stored})`;
const SEALED = "enc:v1:1:aaa:bbb:ccc";

describe("which columns are sealed", () => {
  it("only names models and columns that exist, so a renamed column cannot silently stop being opened", () => {
    const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, new Set(m.fields.map((f) => f.name))]));
    for (const [model, cols] of Object.entries(SEALED_COLUMNS)) {
      expect(models.has(model), model).toBe(true);
      for (const c of cols) expect(models.get(model)!.has(c), `${model}.${c}`).toBe(true);
      expect(models.get(model)!.has("id") && models.get(model)!.has("organizationId"), `${model} has id and organizationId`).toBe(true);
    }
  });
});

describe("widening a select so a sealed value can be opened", () => {
  it("leaves a query with no select alone, and one that does not ask for a sealed column", () => {
    expect(planFor("Employee", { where: { id: "x" } }, rel).args).toEqual({ where: { id: "x" } });
    const a = { select: { firstName: true } };
    expect(planFor("Employee", a, rel).args).toEqual(a);
    expect(planFor("Employee", a, rel).plan.inject).toEqual([]);
  });

  it("adds the row id and the company when a select asks for a sealed column, and remembers that it did", () => {
    const input = { select: { accountNumber: true } };
    const { args, plan } = planFor("Employee", input, rel);
    expect(args).toEqual({ select: { accountNumber: true, id: true, organizationId: true } });
    expect(plan.inject.sort()).toEqual(["id", "organizationId"]);
    expect(input).toEqual({ select: { accountNumber: true } }); // the caller's own object is not changed
  });

  it("adds only what is missing", () => {
    const { args, plan } = planFor("Employee", { select: { id: true, accountNumber: true } }, rel);
    expect(args).toEqual({ select: { id: true, accountNumber: true, organizationId: true } });
    expect(plan.inject).toEqual(["organizationId"]);
  });

  it("reaches into a nested select", () => {
    const { args, plan } = planFor("PayrollRecord", { select: { netPay: true, employee: { select: { taxId: true } } } }, rel);
    expect(args).toEqual({ select: { netPay: true, employee: { select: { taxId: true, id: true, organizationId: true } } } });
    expect(plan.inject).toEqual([]);
    expect(plan.children.employee.inject.sort()).toEqual(["id", "organizationId"]);
  });

  it("reaches into an include that holds a select, and leaves a plain include alone (it already returns whole rows)", () => {
    const a = planFor("PaymentBatch", { include: { transactions: { select: { accountNumber: true } }, run: true } }, rel);
    expect(a.args).toEqual({ include: { transactions: { select: { accountNumber: true, id: true, organizationId: true } }, run: true } });
    const b = { include: { employee: true } };
    expect(planFor("PayrollRecord", b, rel).args).toEqual(b);
  });
});

describe("opening what comes back", () => {
  it("opens a sealed value in a row, naming where it lives, and leaves other fields alone", async () => {
    const row = { id: "e1", organizationId: "o1", firstName: "Ada", accountNumber: SEALED, taxId: null, pensionPin: "plain-pin" };
    await openResult("Employee", row, planFor("Employee", {}, rel).plan, rel, fake);
    expect(row.accountNumber).toBe(`OPEN(o1|Employee.accountNumber|e1|${SEALED})`);
    expect(row.taxId).toBeNull();
    expect(row.pensionPin).toBe("plain-pin");
    expect(row.firstName).toBe("Ada");
  });

  it("does not call the opener for an old, unsealed value (so no key is needed while nothing is sealed)", async () => {
    const opener = vi.fn(fake);
    await openResult("Employee", [{ id: "e1", organizationId: "o1", accountNumber: "0123456789", taxId: "T1", pensionPin: null }], planFor("Employee", {}, rel).plan, rel, opener);
    expect(opener).not.toHaveBeenCalled();
  });

  it("opens every row of a list, and each in its own company and row", async () => {
    const rows = [
      { id: "r1", organizationId: "oA", accountNumber: SEALED },
      { id: "r2", organizationId: "oB", accountNumber: SEALED },
    ];
    await openResult("PaymentTransaction", rows, planFor("PaymentTransaction", {}, rel).plan, rel, fake);
    expect(rows[0].accountNumber).toContain("oA|PaymentTransaction.accountNumber|r1");
    expect(rows[1].accountNumber).toContain("oB|PaymentTransaction.accountNumber|r2");
  });

  it("opens through nested includes, two levels deep, in a model that holds no sealed column itself", async () => {
    const batch = {
      id: "b1",
      organizationId: "o1",
      transactions: [{ id: "t1", organizationId: "o1", accountNumber: SEALED, employee: { id: "e1", organizationId: "o1", accountNumber: SEALED, taxId: SEALED, pensionPin: null }, record: { id: "r1", organizationId: "o1", pensionPin: SEALED } }],
    };
    await openResult("PaymentBatch", batch, planFor("PaymentBatch", { include: { transactions: { include: { employee: true, record: true } } } }, rel).plan, rel, fake);
    const t = batch.transactions[0];
    expect(t.accountNumber).toContain("PaymentTransaction.accountNumber|t1");
    expect(t.employee.accountNumber).toContain("Employee.accountNumber|e1");
    expect(t.employee.taxId).toContain("Employee.taxId|e1");
    expect(t.record.pensionPin).toContain("PayrollRecord.pensionPin|r1");
  });

  it("takes out the fields it added to the select, and keeps the ones the caller asked for", async () => {
    const asked = planFor("Employee", { select: { accountNumber: true } }, rel);
    const row = { accountNumber: SEALED, id: "e1", organizationId: "o1" } as Record<string, unknown>;
    await openResult("Employee", row, asked.plan, rel, fake);
    expect(Object.keys(row)).toEqual(["accountNumber"]);
    const both = planFor("Employee", { select: { id: true, accountNumber: true } }, rel);
    const row2 = { id: "e2", accountNumber: SEALED, organizationId: "o2" } as Record<string, unknown>;
    await openResult("Employee", row2, both.plan, rel, fake);
    expect(Object.keys(row2).sort()).toEqual(["accountNumber", "id"]);
  });

  it("opens through a nested select and strips what it added there too", async () => {
    const p = planFor("PayrollRecord", { select: { employee: { select: { accountNumber: true } } } }, rel);
    const rows = [{ employee: { accountNumber: SEALED, id: "e1", organizationId: "o1" } }] as Array<Record<string, Record<string, unknown>>>;
    await openResult("PayrollRecord", rows, p.plan, rel, fake);
    expect(rows[0].employee.accountNumber).toContain("Employee.accountNumber|e1");
    expect(Object.keys(rows[0].employee)).toEqual(["accountNumber"]);
  });

  it("refuses, loudly, a sealed value it cannot place (no row id or company), and never hands the sealed text on as if it were a number", async () => {
    await expect(openResult("Employee", { accountNumber: SEALED }, planFor("Employee", {}, rel).plan, rel, fake)).rejects.toThrow(SealedReadError);
  });

  it("lets an opener's failure through, so a wrong or missing key stops the request instead of showing blank or sealed text", async () => {
    const failing: Opener = async () => {
      throw new Error("the key is missing");
    };
    await expect(openResult("Employee", { id: "e1", organizationId: "o1", accountNumber: SEALED }, planFor("Employee", {}, rel).plan, rel, failing)).rejects.toThrow("the key is missing");
  });

  it("ignores null, empty and non-object results", async () => {
    for (const v of [null, undefined, 3, "x", []]) await expect(openResult("Employee", v, planFor("Employee", {}, rel).plan, rel, fake)).resolves.toBeUndefined();
  });
});

describe("numbers held inside a JSON column", () => {
  it("opens each sealed number in a change request, in place of its own key, leaving the rest as it is", async () => {
    const row = { id: "c1", organizationId: "o1", status: "PENDING", proposed: { bankName: "GTBank", accountNumber: SEALED, accountName: "ADA" }, previous: { accountNumber: "0123456789" } };
    await openResult("EmployeeChangeRequest", row, planFor("EmployeeChangeRequest", {}, rel).plan, rel, fake);
    expect(row.proposed).toEqual({ bankName: "GTBank", accountNumber: `OPEN(o1|EmployeeChangeRequest.proposed.accountNumber|c1|${SEALED})`, accountName: "ADA" });
    expect(row.previous).toEqual({ accountNumber: "0123456789" }); // from before sealing: untouched
  });

  it("opens through an include, and widens a select of the column so the row id and company come back", async () => {
    const asked = planFor("EmployeeChangeRequest", { select: { proposed: true } }, rel);
    expect(asked.args).toEqual({ select: { proposed: true, id: true, organizationId: true } });
    const rows = [{ proposed: { accountNumber: SEALED }, id: "c1", organizationId: "o1" }] as Array<Record<string, unknown>>;
    await openResult("EmployeeChangeRequest", rows, asked.plan, rel, fake);
    expect(Object.keys(rows[0])).toEqual(["proposed"]);
    expect((rows[0].proposed as Record<string, string>).accountNumber).toContain("EmployeeChangeRequest.proposed.accountNumber|c1");
    const emp = { id: "e1", organizationId: "o1", changeRequests: [{ id: "c9", organizationId: "o1", proposed: { taxId: SEALED } }] };
    await openResult("Employee", emp, planFor("Employee", { include: { changeRequests: true } }, rel).plan, rel, fake);
    expect(emp.changeRequests[0].proposed.taxId).toContain("proposed.taxId|c9");
  });

  it("refuses a sealed number it cannot place", async () => {
    await expect(openResult("EmployeeChangeRequest", { proposed: { accountNumber: SEALED } }, planFor("EmployeeChangeRequest", {}, rel).plan, rel, fake)).rejects.toThrow(SealedReadError);
  });
});
