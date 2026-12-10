import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FieldCryptoError, hashField, isEncrypted, last4Of, maskLast4, normaliseValue, openField, readField, sealField, type FieldBinding } from "@/lib/field-crypto";

/**
 * D8-1: the pure library that seals a sensitive value so a stolen dump cannot read it, and works out the keyed hash used to find duplicates. No database and no environment here:
 * keys are passed in. Every value below is invented.
 */
const key = (n = 1) => ({ version: n, enc: randomBytes(32), mac: randomBytes(32) });
const where: FieldBinding = { orgId: "org_a", table: "Employee", column: "ninEnc", rowId: "row_1" };
const NIN = "12345678901";

describe("sealing a value", () => {
  it("round-trips, and what is stored is not the value", () => {
    const k = key();
    const stored = sealField(NIN, k, where);
    expect(stored.startsWith("enc:v1:1:")).toBe(true);
    expect(stored).not.toContain(NIN);
    expect(isEncrypted(stored)).toBe(true);
    expect(openField(stored, () => k.enc, where)).toBe(NIN);
  });

  it("uses a fresh nonce each time, so the same value never looks the same twice", () => {
    const k = key();
    expect(sealField(NIN, k, where)).not.toBe(sealField(NIN, k, where));
  });

  it("refuses a value that was changed by even one character", () => {
    const k = key();
    const stored = sealField(NIN, k, where);
    const parts = stored.split(":");
    const ct = Buffer.from(parts[5], "base64url");
    ct[0] ^= 1;
    parts[5] = ct.toString("base64url");
    expect(() => openField(parts.join(":"), () => k.enc, where)).toThrow(FieldCryptoError);
  });

  it("refuses the wrong key", () => {
    const stored = sealField(NIN, key(), where);
    expect(() => openField(stored, () => randomBytes(32), where)).toThrow(FieldCryptoError);
  });

  it("refuses to open in another company, table, column or row", () => {
    const k = key();
    const stored = sealField(NIN, k, where);
    for (const other of [{ ...where, orgId: "org_b" }, { ...where, table: "PayrollRecord" }, { ...where, column: "accountNumber" }, { ...where, rowId: "row_2" }])
      expect(() => openField(stored, () => k.enc, other)).toThrow(FieldCryptoError);
  });

  it("asks for the key version written in the value, so an older key still reads after a newer one is added", () => {
    const old = key(1);
    const stored = sealField(NIN, old, where);
    const asked: number[] = [];
    const lookup = (v: number) => {
      asked.push(v);
      if (v === 1) return old.enc;
      throw new Error("unknown version");
    };
    expect(openField(stored, lookup, where)).toBe(NIN);
    expect(asked).toEqual([1]);
    expect(sealField(NIN, key(2), where).startsWith("enc:v1:2:")).toBe(true);
  });

  it("does not seal an empty value or accept a key of the wrong size", () => {
    expect(() => sealField("", key(), where)).toThrow(FieldCryptoError);
    expect(() => sealField(NIN, { version: 1, enc: randomBytes(16) }, where)).toThrow(FieldCryptoError);
  });

  it("never puts the key or the value in an error message", () => {
    const k = key();
    const stored = sealField(NIN, k, where);
    try {
      openField(stored, () => randomBytes(32), { ...where, rowId: "row_x" });
    } catch (e) {
      const msg = String((e as Error).message);
      expect(msg).not.toContain(NIN);
      expect(msg).not.toContain(k.enc.toString("base64"));
      expect(msg).not.toContain(k.enc.toString("hex"));
    }
  });
});

describe("reading a column that may still hold an old, unsealed value", () => {
  it("returns an old plain value as it is, but still refuses a damaged sealed one", () => {
    const k = key();
    expect(readField("0123456789", () => k.enc, where)).toBe("0123456789");
    expect(readField(null, () => k.enc, where)).toBeNull();
    const stored = sealField(NIN, k, where);
    expect(readField(stored, () => k.enc, where)).toBe(NIN);
    expect(() => readField(stored.slice(0, -4), () => k.enc, where)).toThrow(FieldCryptoError);
  });
});

describe("the keyed hash used to find a duplicate", () => {
  const mac = randomBytes(32);

  it("is the same for the same number however it was typed", () => {
    expect(hashField(mac, "BANK_ACCOUNT", "0123 456 789")).toBe(hashField(mac, "BANK_ACCOUNT", "0123456789"));
    expect(hashField(mac, "NIN", "123-4567-8901")).toBe(hashField(mac, "NIN", "12345678901"));
    expect(hashField(mac, "TAX_ID", "ab 12 cd")).toBe(hashField(mac, "TAX_ID", "AB12CD"));
  });

  it("differs between two companies' keys, and between kinds of number", () => {
    expect(hashField(mac, "NIN", NIN)).not.toBe(hashField(randomBytes(32), "NIN", NIN));
    expect(hashField(mac, "NIN", NIN)).not.toBe(hashField(mac, "BANK_ACCOUNT", NIN));
  });

  it("is 64 hex characters and does not contain the value", () => {
    const h = hashField(mac, "NIN", NIN);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(NIN);
  });

  it("is nothing for an empty value, so a blank is never a match", () => {
    expect(hashField(mac, "NIN", "")).toBeNull();
    expect(hashField(mac, "NIN", "  - ")).toBeNull();
    expect(hashField(mac, "NIN", null)).toBeNull();
  });

  it("needs a 32-byte key", () => {
    expect(() => hashField(randomBytes(8), "NIN", NIN)).toThrow(FieldCryptoError);
  });
});

describe("what may be shown", () => {
  it("keeps the last four, hides the rest and does not show the length", () => {
    expect(normaliseValue("BANK_ACCOUNT", " 0123-456 789 ")).toBe("0123456789");
    expect(last4Of("BANK_ACCOUNT", "0123456789")).toBe("6789");
    expect(maskLast4("6789")).toBe("••••6789");
    expect(maskLast4(last4Of("NIN", NIN))).toBe("••••8901");
    expect(maskLast4(null)).toBe("");
    expect(last4Of("NIN", "12")).toBe("");
  });
});
