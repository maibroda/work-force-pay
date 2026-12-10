import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { buildRelations, SEALED_COLUMNS, SEALED_JSON } from "@/lib/sealed-read";
import { COMPANIONS, sealWrite, SealedWriteError, type Writer } from "@/lib/sealed-write";

/**
 * D8 sealing on write: the logic of the hook that seals bank, tax and pension numbers (and, on the employee, their keyed hashes and last four) on every write. No database: a fake writer
 * stands in for the key service. Every value is invented.
 */
const rel = buildRelations(Prisma.dmmf.datamodel.models);
let n = 0;
function writer(over: Partial<Writer> = {}): Writer & { protect: ReturnType<typeof vi.fn>; rowOf: ReturnType<typeof vi.fn>; seal: ReturnType<typeof vi.fn> } {
  return {
    newId: () => `id${++n}`,
    seal: vi.fn(async (orgId: string, place: { table: string; column: string; rowId: string }, plain: string) => `enc:v1:JSON(${orgId}|${place.table}.${place.column}|${place.rowId}|${plain})`),
    protect: vi.fn(async (orgId: string, kind: string, place: { table: string; column: string; rowId: string }, plain: string) => ({ enc: `enc:v1:SEALED(${orgId}|${place.table}.${place.column}|${place.rowId}|${plain})`, hash: `H(${kind}|${plain})`, last4: plain.length >= 8 ? plain.slice(-4) : "" })),
    rowOf: vi.fn(async () => ({ id: "row1", organizationId: "orgX" })),
    ...over,
  } as never;
}
const seal = (model: string, op: string, args: unknown, w = writer()) => sealWrite(model, op, args, rel, w);

describe("what is sealed on write", () => {
  it("covers exactly the columns the read side opens, and every column exists", () => {
    for (const [model, cols] of Object.entries(SEALED_COLUMNS)) {
      expect(Object.keys(COMPANIONS[model] ?? {}).sort(), model).toEqual([...cols].sort());
      const fields = new Set(Prisma.dmmf.datamodel.models.find((m) => m.name === model)!.fields.map((f) => f.name));
      for (const c of Object.values(COMPANIONS[model])) for (const col of [c.hash, c.last4]) if (col) expect(fields.has(col), `${model}.${col}`).toBe(true);
    }
  });

  it("leaves other models, other columns and other operations alone", async () => {
    const w = writer();
    const a = { data: { firstName: "Ada" } };
    expect(await seal("Employee", "create", a, w)).toEqual(a);
    expect(await seal("Employee", "findMany", { where: {} }, w)).toEqual({ where: {} });
    expect(await seal("Vendor", "create", { data: { accountNumber: "0123456789" } }, w)).toEqual({ data: { accountNumber: "0123456789" } });
    expect(w.protect).not.toHaveBeenCalled();
  });
});

describe("creating", () => {
  it("seals the numbers, bound to the company, the table, the column and the row id made BEFORE sealing", async () => {
    const w = writer();
    const out = (await seal("Employee", "create", { data: { organizationId: "o1", firstName: "Ada", accountNumber: "0123456789", taxId: "TIN-1", pensionPin: "PEN-100200" } }, w)) as { data: Record<string, unknown> };
    const id = out.data.id as string;
    expect(id).toMatch(/^id\d+$/);
    expect(out.data.accountNumber).toBe(`enc:v1:SEALED(o1|Employee.accountNumber|${id}|0123456789)`);
    expect(out.data.taxId).toContain(`Employee.taxId|${id}`);
    expect(out.data.pensionPin).toContain(`Employee.pensionPin|${id}`);
    expect(out.data.firstName).toBe("Ada");
  });

  it("keeps the keyed hashes and the last four beside an employee's sealed numbers", async () => {
    const out = (await seal("Employee", "create", { data: { organizationId: "o1", accountNumber: "0123456789", taxId: "TIN-1", pensionPin: "PEN-100200" } })) as { data: Record<string, unknown> };
    expect(out.data).toMatchObject({ accountNumberHash: "H(BANK_ACCOUNT|0123456789)", accountNumberLast4: "6789", taxIdHash: "H(TAX_ID|TIN-1)", pensionPinHash: "H(PENSION_PIN|PEN-100200)" });
  });

  it("uses the id the caller gave, and takes the company from a connect", async () => {
    const out = (await seal("PayrollRecord", "create", { data: { id: "rec9", organization: { connect: { id: "o7" } }, accountNumber: "0123456789" } })) as { data: Record<string, unknown> };
    expect(out.data.accountNumber).toBe("enc:v1:SEALED(o7|PayrollRecord.accountNumber|rec9|0123456789)");
    expect(out.data).not.toHaveProperty("accountNumberHash"); // snapshots carry no hash
  });

  it("stores a blank as nothing, and clears the companions", async () => {
    const w = writer();
    const out = (await seal("Employee", "create", { data: { organizationId: "o1", accountNumber: "  ", taxId: null } }, w)) as { data: Record<string, unknown> };
    expect(out.data).toMatchObject({ accountNumber: null, accountNumberHash: null, accountNumberLast4: null, taxId: null, taxIdHash: null });
    expect(w.protect).not.toHaveBeenCalled();
  });

  it("refuses a create it cannot place in a company, and a value that is already sealed", async () => {
    await expect(seal("Employee", "create", { data: { accountNumber: "0123456789" } })).rejects.toThrow(SealedWriteError);
    await expect(seal("Employee", "create", { data: { organizationId: "o1", accountNumber: "enc:v1:1:a:b:c" } })).rejects.toThrow(SealedWriteError);
  });

  it("gives every row of a createMany its own id and seal", async () => {
    const out = (await seal("PayrollRecord", "createMany", { data: [{ organizationId: "o1", accountNumber: "0123456789" }, { organizationId: "o1", accountNumber: "0123456789" }] })) as { data: Array<Record<string, string>> };
    expect(out.data[0].id).not.toBe(out.data[1].id);
    expect(out.data[0].accountNumber).not.toBe(out.data[1].accountNumber);
    expect(out.data[1].accountNumber).toContain(out.data[1].id);
  });

  it("seals a nested create, under the nested table", async () => {
    const out = (await seal("PaymentBatch", "create", { data: { organizationId: "o1", batchNumber: "B1", transactions: { create: [{ organizationId: "o1", accountNumber: "0123456789" }, { organizationId: "o1", accountNumber: "2000000001" }] } } })) as { data: { transactions: { create: Array<Record<string, string>> } } };
    const [a, b] = out.data.transactions.create;
    expect(a.accountNumber).toBe(`enc:v1:SEALED(o1|PaymentTransaction.accountNumber|${a.id}|0123456789)`);
    expect(b.accountNumber).toContain(`|${b.id}|2000000001`);
  });

  it("does not change the caller's own object", async () => {
    const input = { data: { organizationId: "o1", accountNumber: "0123456789" } };
    await seal("Employee", "create", input);
    expect(input).toEqual({ data: { organizationId: "o1", accountNumber: "0123456789" } });
  });

  it("seals an upsert's create side, and its update side against the row that is found", async () => {
    const w = writer();
    const out = (await seal("Employee", "upsert", { where: { id: "e1" }, create: { organizationId: "o1", accountNumber: "0123456789" }, update: { accountNumber: "2000000001" } }, w)) as { create: Record<string, string>; update: Record<string, string> };
    expect(out.create.accountNumber).toContain(`|${out.create.id}|`);
    expect(out.update.accountNumber).toBe("enc:v1:SEALED(orgX|Employee.accountNumber|row1|2000000001)");
    expect(w.rowOf).toHaveBeenCalledWith("Employee", { id: "e1" });
  });
});

describe("updating", () => {
  it("looks the row up, and seals against the row's own id and company", async () => {
    const w = writer();
    const out = (await seal("Employee", "update", { where: { id: "e1" }, data: { accountNumber: "0123456789", firstName: "Ada" } }, w)) as { data: Record<string, unknown> };
    expect(w.rowOf).toHaveBeenCalledWith("Employee", { id: "e1" });
    expect(out.data).toMatchObject({ accountNumber: "enc:v1:SEALED(orgX|Employee.accountNumber|row1|0123456789)", accountNumberHash: "H(BANK_ACCOUNT|0123456789)", accountNumberLast4: "6789", firstName: "Ada" });
  });

  it("unwraps { set }", async () => {
    const out = (await seal("PaymentTransaction", "update", { where: { id: "t1" }, data: { accountNumber: { set: "0123456789" } } })) as { data: Record<string, unknown> };
    expect(out.data.accountNumber).toBe("enc:v1:SEALED(orgX|PaymentTransaction.accountNumber|row1|0123456789)");
  });

  it("clearing a number needs no lookup and clears the companions", async () => {
    const w = writer();
    const out = (await seal("Employee", "update", { where: { id: "e1" }, data: { accountNumber: null, taxId: null } }, w)) as { data: Record<string, unknown> };
    expect(w.rowOf).not.toHaveBeenCalled();
    expect(out.data).toMatchObject({ accountNumber: null, accountNumberHash: null, accountNumberLast4: null, taxId: null, taxIdHash: null });
  });

  it("does not look anything up when no sealed column is touched", async () => {
    const w = writer();
    await seal("Employee", "update", { where: { id: "e1" }, data: { firstName: "Ada" } }, w);
    expect(w.rowOf).not.toHaveBeenCalled();
  });

  it("refuses when the row cannot be found, instead of writing the number plain", async () => {
    await expect(seal("Employee", "update", { where: { id: "gone" }, data: { accountNumber: "0123456789" } }, writer({ rowOf: vi.fn(async () => null) }))).rejects.toThrow(SealedWriteError);
  });

  it("refuses to set a number on many rows at once, or inside a nested update, because each row needs its own seal", async () => {
    await expect(seal("Employee", "updateMany", { where: {}, data: { accountNumber: "0123456789" } })).rejects.toThrow(SealedWriteError);
    await expect(seal("Employee", "updateMany", { where: {}, data: { accountNumber: null } })).resolves.toBeTruthy();
    await expect(seal("PaymentBatch", "update", { where: { id: "b" }, data: { transactions: { update: { where: { id: "t" }, data: { accountNumber: "0123456789" } } } } })).rejects.toThrow(SealedWriteError);
  });
});

describe("numbers held inside a JSON column (a change request's old and new values)", () => {
  it("only names models, JSON columns and keys that exist", () => {
    for (const [model, cols] of Object.entries(SEALED_JSON)) {
      const m = Prisma.dmmf.datamodel.models.find((x) => x.name === model)!;
      expect(m, model).toBeTruthy();
      for (const col of Object.keys(cols)) expect(m.fields.find((f) => f.name === col)?.type, `${model}.${col}`).toBe("Json");
    }
  });

  it("seals each listed number on create, bound to its column, key and row, and leaves the other values and blanks alone", async () => {
    const w = writer();
    const out = (await seal("EmployeeChangeRequest", "create", { data: { organizationId: "o1", kind: "BANK", reason: "r", proposed: { bankName: "GTBank", accountNumber: "0123456789", accountName: "ADA" }, previous: { bankName: "Zenith", accountNumber: "", accountName: null } } }, w)) as { data: { id: string; proposed: Record<string, unknown>; previous: Record<string, unknown> } };
    const id = out.data.id;
    expect(out.data.proposed).toEqual({ bankName: "GTBank", accountNumber: `enc:v1:JSON(o1|EmployeeChangeRequest.proposed.accountNumber|${id}|0123456789)`, accountName: "ADA" });
    expect(out.data.previous).toEqual({ bankName: "Zenith", accountNumber: "", accountName: null });
    expect(w.seal).toHaveBeenCalledTimes(1);
  });

  it("seals the three kinds in both columns", async () => {
    const out = (await seal("EmployeeChangeRequest", "create", { data: { organizationId: "o1", proposed: { taxId: "T1" }, previous: { pensionPin: "P1" } } })) as { data: { proposed: Record<string, string>; previous: Record<string, string> } };
    expect(out.data.proposed.taxId).toContain("proposed.taxId");
    expect(out.data.previous.pensionPin).toContain("previous.pensionPin");
  });

  it("refuses a value that is already sealed, and a create it cannot place in a company", async () => {
    await expect(seal("EmployeeChangeRequest", "create", { data: { organizationId: "o1", proposed: { accountNumber: "enc:v1:1:a:b:c" } } })).rejects.toThrow(SealedWriteError);
    await expect(seal("EmployeeChangeRequest", "create", { data: { proposed: { accountNumber: "0123456789" } } })).rejects.toThrow(SealedWriteError);
  });

  it("lets erasure overwrite the values on many rows at once, because what it leaves holds no number", async () => {
    const w = writer();
    const args = { where: { employeeId: "e1" }, data: { proposed: { removed: true }, previous: { removed: true }, reason: "Removed" } };
    expect(await seal("EmployeeChangeRequest", "updateMany", args, w)).toEqual(args);
    expect(w.seal).not.toHaveBeenCalled();
    expect(w.rowOf).not.toHaveBeenCalled();
  });

  it("an update of the column looks the row up; many rows at once is refused; a change to other columns needs nothing", async () => {
    const w = writer();
    const out = (await seal("EmployeeChangeRequest", "update", { where: { id: "c1" }, data: { proposed: { accountNumber: "0123456789" } } }, w)) as { data: { proposed: Record<string, string> } };
    expect(out.data.proposed.accountNumber).toBe("enc:v1:JSON(orgX|EmployeeChangeRequest.proposed.accountNumber|row1|0123456789)");
    await expect(seal("EmployeeChangeRequest", "updateMany", { where: {}, data: { proposed: { accountNumber: "0123456789" } } })).rejects.toThrow(SealedWriteError);
    const w2 = writer();
    await seal("EmployeeChangeRequest", "update", { where: { id: "c1" }, data: { status: "APPROVED" } }, w2);
    expect(w2.rowOf).not.toHaveBeenCalled();
  });
});
