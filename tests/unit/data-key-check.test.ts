import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkDataKeys, dataKeyBinding, describeKeyCheck, keyCheckPassed, sealedSampleQuery, type SealedSample, type StoredDataKey } from "@/lib/data-key-check";
import { sealField } from "@/lib/field-crypto";
import { checkFieldKey } from "@/lib/launch-readiness";
import { SEALED_COLUMNS, SEALED_JSON } from "@/lib/sealed-read";

/** Plan docs/plans/restore-proves-the-key.md: a backup is only as good as the key that opens it. All keys and numbers invented. */

const b64 = (b: Buffer) => b.toString("base64");
const MASTER = randomBytes(32);
const OTHER = randomBytes(32);
const ENV = { FIELD_MASTER_KEY_V1: b64(MASTER) };
const NUMBER = "0123456789";

/** A company's stored key, wrapped the way the app wraps it, and the raw key that seals its values. */
function company(master = MASTER, masterVersion = 1, status = "ACTIVE") {
  const organizationId = randomUUID();
  const id = randomUUID();
  const enc = randomBytes(32);
  const wrap = (raw: Buffer, column: "wrappedEnc" | "wrappedMac") => sealField(b64(raw), { version: masterVersion, enc: master }, dataKeyBinding(organizationId, id, column));
  const key: StoredDataKey = { id, organizationId, version: 1, wrappedEnc: wrap(enc, "wrappedEnc"), wrappedMac: wrap(randomBytes(32), "wrappedMac"), status };
  const sample = (table = "Employee", column = "accountNumber"): SealedSample => {
    const rowId = randomUUID();
    return { table, column, rowId, organizationId, stored: sealField(NUMBER, { version: 1, enc }, { orgId: organizationId, table, column, rowId }) };
  };
  return { key, sample };
}

describe("testing stored company keys against the master key", () => {
  it("opens every company key and sample with the right master key", () => {
    const [a, b] = [company(), company()];
    const r = checkDataKeys([a.key, b.key], [a.sample(), a.sample("PayrollRecord", "taxId"), b.sample("EmployeeChangeRequest", "proposed.pensionPin")], ENV);
    expect(r).toMatchObject({ keys: 2, opened: 2, samples: 3, samplesOpened: 3, destroyed: 0, missing: [], failedColumns: [] });
    expect(keyCheckPassed(r)).toBe(true);
  });

  it("opens none with a different key of the right length, and says how many", () => {
    const all = [company(), company(), company(), company()];
    const r = checkDataKeys(all.map((c) => c.key), all.map((c) => c.sample()), { FIELD_MASTER_KEY_V1: b64(OTHER) });
    expect(r).toMatchObject({ keys: 4, opened: 0, samples: 4, samplesOpened: 0, missing: [], failedColumns: ["Employee.accountNumber"] });
    expect(keyCheckPassed(r)).toBe(false);
    expect(describeKeyCheck(r).join(" ")).toMatch(/0 of 4 company key/);
  });

  it("fails when the key is not set while company keys exist", () => {
    const r = checkDataKeys([company().key], [], {});
    expect(r).toMatchObject({ keys: 1, opened: 0, missing: [1] });
    expect(keyCheckPassed(r)).toBe(false);
    expect(describeKeyCheck(r).join(" ")).toMatch(/FIELD_MASTER_KEY_V1/);
  });

  it("needs the older version a key was wrapped with, not only the current one", () => {
    const old = company(MASTER, 1);
    const newer = company(OTHER, 2);
    const env = { FIELD_MASTER_KEY_V2: b64(OTHER), FIELD_MASTER_KEY_CURRENT: "2" };
    const r = checkDataKeys([old.key, newer.key], [], env);
    expect(r).toMatchObject({ keys: 2, opened: 1, missing: [1] });
    expect(keyCheckPassed(r)).toBe(false);
    expect(keyCheckPassed(checkDataKeys([old.key, newer.key], [], { ...env, FIELD_MASTER_KEY_V1: b64(MASTER) }))).toBe(true);
  });

  it("skips destroyed keys and the values sealed with them", () => {
    const gone = company(MASTER, 1, "DESTROYED");
    const r = checkDataKeys([gone.key, company().key], [gone.sample()], ENV);
    expect(r).toMatchObject({ keys: 1, opened: 1, destroyed: 1, samples: 0 });
    expect(keyCheckPassed(r)).toBe(true);
  });

  it("says the key was not tested when nothing is sealed yet, without failing", () => {
    const r = checkDataKeys([], [], {});
    expect(r).toMatchObject({ keys: 0, samples: 0 });
    expect(keyCheckPassed(r)).toBe(true);
    expect(describeKeyCheck(r).join(" ")).toMatch(/not tested/);
  });

  it("fails a sealed value that has been moved to another row, or that no stored key belongs to", () => {
    const a = company();
    const moved = { ...a.sample(), rowId: randomUUID() };
    const orphan = company().sample("PaymentTransaction", "accountNumber");
    const r = checkDataKeys([a.key], [moved, orphan, a.sample("Employee", "taxId")], ENV);
    expect(r).toMatchObject({ opened: 1, samples: 3, samplesOpened: 1 });
    expect(r.failedColumns).toEqual(["Employee.accountNumber", "PaymentTransaction.accountNumber"]);
    expect(keyCheckPassed(r)).toBe(false);
  });

  it("never puts a key, a sealed value or a number in what it reports", () => {
    const a = company();
    const s = a.sample();
    for (const env of [ENV, { FIELD_MASTER_KEY_V1: b64(OTHER) }, {}]) {
      const r = checkDataKeys([a.key], [s], env);
      const text = JSON.stringify(r) + describeKeyCheck(r).join(" ");
      for (const secret of [b64(MASTER), b64(OTHER), NUMBER, s.stored, a.key.wrappedEnc]) expect(text).not.toContain(secret);
    }
  });

  it("samples every column the app seals", () => {
    const query = sealedSampleQuery();
    const columns = [
      ...Object.entries(SEALED_COLUMNS).flatMap(([t, cs]) => cs.map((c) => [t, c])),
      ...Object.entries(SEALED_JSON).flatMap(([t, js]) => Object.entries(js).flatMap(([j, ks]) => ks.map((k) => [t, `${j}.${k}`]))),
      ["Employee", "ninEnc"],
    ];
    for (const [table, column] of columns) expect(query).toContain(`'${table}' as "table", '${column}' as "column"`);
  });
});

describe("the launch checklist item, against the stored keys", () => {
  const check = (env: Record<string, string>, keys: StoredDataKey[]) => checkFieldKey(env, checkDataKeys(keys, [], env));

  it("is done when the key opens what is stored, and says how many", () => {
    const r = check(ENV, [company().key, company().key]);
    expect(r.status).toBe("DONE");
    expect(r.evidence.join(" ")).toMatch(/opens all 2 company keys/);
  });

  it("is not done with another well-formed key", () => {
    const r = check({ FIELD_MASTER_KEY_V1: b64(OTHER) }, [company().key]);
    expect(r.status).toBe("TODO");
    expect(r.evidence.join(" ")).toMatch(/opens 0 of 1 company key/);
  });

  it("is done, saying it is untested, when nothing is sealed yet", () => {
    const r = check(ENV, []);
    expect(r.status).toBe("DONE");
    expect(r.evidence.join(" ")).toMatch(/not yet been tested/);
  });
});
