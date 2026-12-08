import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createClient, createContract, listContracts } from "@/server/services/clients";
import { isolatedOrg, uid } from "../helpers";

/**
 * D7, SLICE 1 (core workflow audit): the contract records WHAT AN INVOICE ON IT NEEDS BEFORE IT CAN BE ISSUED. Groundwork only: nothing reads it yet, so no invoice, payroll or
 * figure changes. Every contract, existing and new, is on "a locked payroll", which is exactly today's rule (generateInvoices refuses an unlocked payroll, covered in the billing tests).
 * The other value, "a locked attendance period", exists in the database for slice 3 but cannot be chosen anywhere yet.
 */
describe("a contract's invoice basis (D7 slice 1)", () => {
  it("a new contract is on a locked payroll, which is today's rule", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const client = await createClient(admin, { name: `Basis Client ${uid()}` });
    const c = await createContract(admin, { clientId: client.id, name: `Basis ${uid()}`, startDate: "2026-01-01" });
    const stored = await db.contract.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.invoiceBasis).toBe("PAYROLL_LOCKED");
  });

  it("the contract list carries it, scoped to the company", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const client = await createClient(admin, { name: `Basis List ${uid()}` });
    await createContract(admin, { clientId: client.id, name: `Basis L ${uid()}`, startDate: "2026-01-01" });
    const mine = await listContracts(admin);
    expect(mine.length).toBe(1);
    expect(mine[0].invoiceBasis).toBe("PAYROLL_LOCKED");
    const other = await isolatedOrg();
    expect(await listContracts(other.ctx("COMPANY_ADMIN"))).toEqual([]);
  });

  it("every contract already on the database is on a locked payroll: the migration changed no behaviour", async () => {
    expect(await db.contract.count({ where: { invoiceBasis: { not: "PAYROLL_LOCKED" } } })).toBe(0);
  });

  it("the database refuses a basis it does not know", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const client = await createClient(admin, { name: `Basis Bad ${uid()}` });
    const c = await createContract(admin, { clientId: client.id, name: `Basis B ${uid()}`, startDate: "2026-01-01" });
    await expect(db.$executeRawUnsafe(`UPDATE "Contract" SET "invoiceBasis" = 'SOMETHING_ELSE' WHERE id = '${c.id}'`)).rejects.toThrow();
  });

  it("creating a contract cannot choose the other basis yet: it is ignored by the input rules, and the stored value stays on a locked payroll", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const client = await createClient(admin, { name: `Basis Pick ${uid()}` });
    const c = await createContract(admin, { clientId: client.id, name: `Basis P ${uid()}`, startDate: "2026-01-01", invoiceBasis: "ATTENDANCE_LOCKED" } as never);
    expect((await db.contract.findUniqueOrThrow({ where: { id: c.id } })).invoiceBasis).toBe("PAYROLL_LOCKED");
  });
});
