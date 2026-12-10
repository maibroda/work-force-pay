import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { maskLast4 } from "@/lib/field-crypto";
import { createEmployee } from "@/server/services/employees";
import { clearKeyCache, dataKeys, FieldKeyError, hashValue, openValue, protectValue, sealValue } from "@/server/services/field-keys";
import { findEmployeesWithSameValue, protectEmployeeNin, revealEmployeeNin } from "@/server/services/employee-sensitive";
import { isolatedOrg } from "../helpers";

/**
 * D8-2 and D8-3 (docs/plans/d8-foundation.md): the company's data keys, wrapped by a master key that lives outside the database; sealed values; the keyed hash that finds duplicates; and the
 * reveal that needs a permission and a reason. All data invented.
 */
const B = (n: number) => randomBytes(n).toString("base64");
const NIN = "12345678901";
const where = (rowId: string) => ({ table: "Employee", column: "ninEnc", rowId });

afterEach(() => clearKeyCache());

async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const was: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    was[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  clearKeyCache();
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(env)) {
      if (was[k] === undefined) delete process.env[k];
      else process.env[k] = was[k];
    }
    clearKeyCache();
  }
}

describe("a company's data keys", () => {
  it("are made on first use, once, and are stored wrapped, never as the raw key", async () => {
    const t = await isolatedOrg();
    const k = await dataKeys(t.org.id);
    expect(k.version).toBe(1);
    const rows = await db.organizationDataKey.findMany({ where: { organizationId: t.org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACTIVE");
    expect(rows[0].wrappedEnc.startsWith("enc:v1:")).toBe(true);
    for (const raw of [k.enc, k.mac]) {
      for (const text of [raw.toString("base64"), raw.toString("hex"), raw.toString("base64url")]) expect(JSON.stringify(rows)).not.toContain(text);
    }
  });

  it("are not doubled when several first uses arrive at once", async () => {
    const t = await isolatedOrg();
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => dataKeys(t.org.id)));
    expect(await db.organizationDataKey.count({ where: { organizationId: t.org.id } })).toBe(1);
    expect(new Set(all.map((k) => k.enc.toString("hex"))).size).toBe(1);
  });

  it("differ between companies, and a value sealed for one will not open for another", async () => {
    const a = await isolatedOrg();
    const b = await isolatedOrg();
    const ka = await dataKeys(a.org.id);
    const kb = await dataKeys(b.org.id);
    expect(ka.enc.equals(kb.enc)).toBe(false);
    expect(ka.mac.equals(kb.mac)).toBe(false);
    const stored = await sealValue(a.org.id, where("row_1"), NIN);
    expect(await openValue(a.org.id, where("row_1"), stored)).toBe(NIN);
    await expect(openValue(b.org.id, where("row_1"), stored)).rejects.toThrow();
    expect(await hashValue(a.org.id, "NIN", NIN)).not.toBe(await hashValue(b.org.id, "NIN", NIN));
  });

  it("are refused, loudly and writing nothing, when the master key is missing or the wrong size", async () => {
    const t = await isolatedOrg();
    await withEnv({ FIELD_MASTER_KEY_V1: undefined, FIELD_MASTER_KEY_CURRENT: undefined }, async () => {
      await expect(dataKeys(t.org.id)).rejects.toThrow(FieldKeyError);
    });
    await withEnv({ FIELD_MASTER_KEY_V1: Buffer.from("too short").toString("base64") }, async () => {
      const e = await dataKeys(t.org.id).catch((x: Error) => x);
      expect(e).toBeInstanceOf(FieldKeyError);
      expect(String((e as Error).message)).not.toContain(process.env.FIELD_MASTER_KEY_V1 ?? "no-key");
    });
    expect(await db.organizationDataKey.count({ where: { organizationId: t.org.id } })).toBe(0);
  });

  it("are not made again for a company whose keys were destroyed, and a destroyed company's values stay shut", async () => {
    const t = await isolatedOrg();
    const stored = await sealValue(t.org.id, where("row_1"), NIN);
    await db.$executeRawUnsafe(`UPDATE "OrganizationDataKey" SET status = 'DESTROYED', "wrappedEnc" = '', "wrappedMac" = '' WHERE "organizationId" = '${t.org.id}'`);
    clearKeyCache();
    await expect(openValue(t.org.id, where("row_1"), stored)).rejects.toThrow(FieldKeyError);
    await expect(sealValue(t.org.id, where("row_2"), NIN)).rejects.toThrow(FieldKeyError);
    expect(await db.organizationDataKey.count({ where: { organizationId: t.org.id } })).toBe(1);
  });

  it("keep reading old values after the master key is replaced, and use the new master key for new companies", async () => {
    const old = await isolatedOrg();
    const stored = await sealValue(old.org.id, where("row_1"), NIN);
    await withEnv({ FIELD_MASTER_KEY_V2: B(32), FIELD_MASTER_KEY_CURRENT: "2" }, async () => {
      expect(await openValue(old.org.id, where("row_1"), stored)).toBe(NIN);
      const fresh = await isolatedOrg();
      await dataKeys(fresh.org.id);
      const row = await db.organizationDataKey.findFirstOrThrow({ where: { organizationId: fresh.org.id } });
      expect(row.wrappedEnc.startsWith("enc:v1:2:")).toBe(true);
      const oldRow = await db.organizationDataKey.findFirstOrThrow({ where: { organizationId: old.org.id } });
      expect(oldRow.wrappedEnc.startsWith("enc:v1:1:")).toBe(true);
    });
  });

  it("cannot be deleted, and the wrapped key cannot be rewritten except to destroy it", async () => {
    const t = await isolatedOrg();
    await dataKeys(t.org.id);
    await expect(db.$executeRawUnsafe(`DELETE FROM "OrganizationDataKey" WHERE "organizationId" = '${t.org.id}'`)).rejects.toThrow(/cannot be deleted/);
    await expect(db.$executeRawUnsafe(`UPDATE "OrganizationDataKey" SET "wrappedEnc" = 'enc:v1:1:a:b:c' WHERE "organizationId" = '${t.org.id}'`)).rejects.toThrow(/cannot be rewritten/);
    expect(await db.organizationDataKey.count({ where: { organizationId: t.org.id } })).toBe(1);
  });

  it("give protectValue a sealed value, a hash and the last four, and nothing at all for a blank", async () => {
    const t = await isolatedOrg();
    const p = await protectValue(t.org.id, "BANK_ACCOUNT", { table: "Employee", column: "accountNumber", rowId: "row_9" }, "0123 456 789");
    expect(p).not.toBeNull();
    expect(p!.enc.startsWith("enc:v1:")).toBe(true);
    expect(p!.enc).not.toContain("0123456789");
    expect(p!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(p!.last4).toBe("6789");
    expect(await protectValue(t.org.id, "BANK_ACCOUNT", { table: "Employee", column: "accountNumber", rowId: "row_9" }, "  ")).toBeNull();
  });
});

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const emp = await createEmployee(hr, { firstName: "Staff", lastName: "One", employmentDate: "2025-01-01", categoryId: t.guardId });
  return { t, hr, emp };
}

async function store(w: Awaited<ReturnType<typeof world>>, nin: string) {
  const p = await protectEmployeeNin(w.t.org.id, w.emp.id, nin);
  await db.employee.update({ where: { id: w.emp.id }, data: p });
  return p;
}

describe("a national ID number on an employee", () => {
  it("is stored sealed, with a hash and the last four, and is shown only masked", async () => {
    const w = await world();
    const p = await store(w, NIN);
    const row = await db.employee.findUniqueOrThrow({ where: { id: w.emp.id } });
    expect(row.ninEnc).toBe(p.ninEnc);
    expect(row.ninEnc!.startsWith("enc:v1:")).toBe(true);
    expect(JSON.stringify(row)).not.toContain(NIN);
    expect(row.ninLast4).toBe("8901");
    expect(maskLast4(row.ninLast4)).toBe("••••8901");
  });

  it("is revealed only to someone allowed, with a reason, and the reveal is recorded without the number", async () => {
    const w = await world();
    await store(w, NIN);
    const other = w.t.ctx("EMPLOYEE", null, 1);
    await expect(revealEmployeeNin(other, w.emp.id, "I would like to look at this one")).rejects.toThrow(/permission/i);
    await expect(revealEmployeeNin(w.hr, w.emp.id, "too short")).rejects.toThrow(/reason/i);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "SENSITIVE_REVEAL" } })).toBe(0);

    expect(await revealEmployeeNin(w.hr, w.emp.id, "Checking the number against the filed copy")).toBe(NIN);
    const logs = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SENSITIVE_REVEAL" } });
    expect(logs).toHaveLength(1);
    expect(logs[0].userId).toBe(w.hr.userId);
    expect(logs[0].entityId).toBe(w.emp.id);
    expect(logs[0].reason).toBe("Checking the number against the filed copy");
    expect(JSON.stringify(await db.auditLog.findMany({ where: { organizationId: w.t.org.id } }))).not.toContain(NIN);
  });

  it("cannot be revealed for another company's employee, or where none is held", async () => {
    const a = await world();
    const b = await world();
    await store(a, NIN);
    await expect(revealEmployeeNin(b.hr, a.emp.id, "Looking at another company's person")).rejects.toThrow(/not found/i);
    await expect(revealEmployeeNin(b.hr, b.emp.id, "Nothing has been stored here yet")).rejects.toThrow(/No national ID/i);
  });

  it("is found again by its hash, however it is typed, inside the company only", async () => {
    const a = await world();
    const b = await world();
    await store(a, NIN);
    await store(b, NIN);
    const found = await findEmployeesWithSameValue(a.hr, "NIN", "1234-5678 901");
    expect(found.map((e) => e.id)).toEqual([a.emp.id]);
    expect(await findEmployeesWithSameValue(a.hr, "NIN", "99999999999")).toEqual([]);
    expect(await findEmployeesWithSameValue(a.hr, "NIN", "")).toEqual([]);
    await expect(findEmployeesWithSameValue(a.t.ctx("EMPLOYEE", null, 1), "NIN", NIN)).rejects.toThrow(/permission/i);
  });

  it("is never left unsealed: nothing in the sealed column lacks the prefix", async () => {
    const w = await world();
    await store(w, NIN);
    const plain = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "Employee" WHERE "ninEnc" IS NOT NULL AND "ninEnc" NOT LIKE 'enc:v1:%'`);
    expect(Number(plain[0].n)).toBe(0);
  });
});
