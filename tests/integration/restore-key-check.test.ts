import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkDataKeys, DATA_KEYS_QUERY, keyCheckPassed, sealedSampleQuery, type SealedSample, type StoredDataKey } from "@/lib/data-key-check";
import { db } from "@/lib/db";
import { protectEmployeeNin } from "@/server/services/employee-sensitive";
import { createEmployee } from "@/server/services/employees";
import { isolatedOrg } from "../helpers";

/**
 * The queries the restore check runs, against values the app itself sealed: they must find them, and the master key the app used must open them. Plan docs/plans/restore-proves-the-key.md.
 * All data invented.
 */
describe("the restore check's queries, on what the app really stores", () => {
  it("opens the company key and one value of each sealed column it finds, and fails with another key", async () => {
    const t = await isolatedOrg();
    const e = await createEmployee(t.ctx("HR_ADMIN"), { firstName: "Kemi", lastName: "Sample", employmentDate: "2026-01-05", categoryId: t.guardId });
    const nin = await protectEmployeeNin(t.org.id, e.id, "12345678901");
    await db.employee.update({ where: { id: e.id }, data: { accountNumber: "0123456789", taxId: "TIN-SYNTH-0001", pensionPin: "PEN100000000001", ...nin } });

    const keys = (await db.$queryRawUnsafe<StoredDataKey[]>(DATA_KEYS_QUERY)).filter((k) => k.organizationId === t.org.id);
    const samples = (await db.$queryRawUnsafe<SealedSample[]>(sealedSampleQuery())).filter((s) => s.organizationId === t.org.id);
    expect(samples.map((s) => `${s.table}.${s.column}`).sort()).toEqual(["Employee.accountNumber", "Employee.ninEnc", "Employee.pensionPin", "Employee.taxId"]);
    for (const s of samples) expect(s.stored.startsWith("enc:v1:")).toBe(true);

    const right = checkDataKeys(keys, samples, process.env);
    expect(right).toMatchObject({ keys: 1, opened: 1, samples: 4, samplesOpened: 4 });
    expect(keyCheckPassed(right)).toBe(true);

    const wrong = checkDataKeys(keys, samples, { FIELD_MASTER_KEY_V1: randomBytes(32).toString("base64") });
    expect(wrong).toMatchObject({ keys: 1, opened: 0, samplesOpened: 0 });
    expect(keyCheckPassed(wrong)).toBe(false);
  });
});
