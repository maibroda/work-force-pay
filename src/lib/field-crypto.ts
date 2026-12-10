import crypto from "node:crypto";

/**
 * D8-1 (docs/plans/d8-foundation.md): sealing a sensitive value (NIN, bank account number, tax ID, pension PIN) so that a stolen database dump or backup cannot read it, and the keyed
 * hash used to find the same number twice. Pure: no database, no environment. The keys are handed in; where they come from and how they are kept is the key service's job
 * (src/server/services/field-keys.ts).
 *
 * A sealed value is text in the column's own place: `enc:v1:<key version>:<nonce>:<tag>:<ciphertext>` (base64url parts). AES-256-GCM, a fresh random nonce for every value. The company,
 * table, column and row id are mixed in as "additional data", so a sealed value copied into another company, table, column or row fails to open. A value that does not start with `enc:` is
 * an old, unsealed one; `readField` returns it unchanged, `openField` refuses it.
 *
 * Nothing here ever puts a key or a value into an error message.
 */

export class FieldCryptoError extends Error {
  constructor(message = "The value could not be sealed or opened.") {
    super(message);
    this.name = "FieldCryptoError";
  }
}

/** Where a sealed value lives. The row id must be known BEFORE sealing, so it is generated first when a row is created. */
export interface FieldBinding {
  orgId: string;
  table: string;
  column: string;
  rowId: string;
}

export const FIELD_PREFIX = "enc:v1:";

/** The kinds of number that get a keyed hash. A hash of one kind can never equal a hash of another. */
export type HashKind = "NIN" | "BANK_ACCOUNT" | "TAX_ID" | "PENSION_PIN";

const aad = (b: FieldBinding) => Buffer.from(`wfp-field-v1|${b.orgId}|${b.table}|${b.column}|${b.rowId}`);
const b64 = (b: Buffer) => b.toString("base64url");
const need32 = (k: Buffer | undefined | null): Buffer => {
  if (!k || k.length !== 32) throw new FieldCryptoError("A key of exactly 32 bytes is needed.");
  return k;
};

export const isEncrypted = (v: string | null | undefined): v is string => typeof v === "string" && v.startsWith("enc:");

/** Seals a value. Refuses an empty one: a blank is stored as nothing, never as a sealed blank. */
export function sealField(plain: string, key: { version: number; enc: Buffer }, where: FieldBinding): string {
  if (typeof plain !== "string" || plain === "") throw new FieldCryptoError("There is nothing to seal.");
  if (!Number.isInteger(key.version) || key.version < 1) throw new FieldCryptoError("The key version is not valid.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", need32(key.enc), iv);
  cipher.setAAD(aad(where));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${FIELD_PREFIX}${key.version}:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(ct)}`;
}

/** The key version a sealed value says it was sealed with. */
export function versionOf(stored: string): number {
  const p = stored.split(":");
  const v = Number(p[2]);
  if (p[0] !== "enc" || p[1] !== "v1" || p.length !== 6 || !Number.isInteger(v) || v < 1) throw new FieldCryptoError();
  return v;
}

/** Opens a sealed value. Throws if the key is wrong, the value was changed, or it is being opened somewhere it was not sealed for. */
export function openField(stored: string, keyFor: (version: number) => Buffer, where: FieldBinding): string {
  if (!isEncrypted(stored)) throw new FieldCryptoError("The value is not sealed.");
  const p = stored.split(":");
  const version = versionOf(stored);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", need32(keyFor(version)), Buffer.from(p[3], "base64url"));
    decipher.setAAD(aad(where));
    decipher.setAuthTag(Buffer.from(p[4], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(p[5], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    // the cause (wrong key, damaged value, wrong place) is deliberately not told apart: nothing here helps a guesser
    throw new FieldCryptoError();
  }
}

/** For a column that may still hold an old plain value: plain comes back as it is, sealed is opened, a damaged sealed value still fails. */
export function readField(stored: string | null | undefined, keyFor: (version: number) => Buffer, where: FieldBinding): string | null {
  if (stored === null || stored === undefined || stored === "") return null;
  return isEncrypted(stored) ? openField(stored, keyFor, where) : stored;
}

/** The value as it is compared and hashed: spaces and dashes taken out, upper case. */
export function normaliseValue(_kind: HashKind, value: string | null | undefined): string {
  return (value ?? "").replace(/[\s-]+/g, "").toUpperCase();
}

/** HMAC-SHA-256 of the tidied value, with the company's own hash key and the kind of number mixed in. Nothing for a blank. Exact matching only: no part of a number can be searched. */
export function hashField(mac: Buffer, kind: HashKind, value: string | null | undefined): string | null {
  const key = need32(mac);
  const v = normaliseValue(kind, value);
  if (!v) return null;
  return crypto.createHmac("sha256", key).update(`wfp-hash-v1|${kind}|${v}`).digest("hex");
}

/** The last four characters, kept for display. Nothing for a value too short for four characters to be a small part of it. */
export function last4Of(kind: HashKind, value: string | null | undefined): string {
  const v = normaliseValue(kind, value);
  return v.length >= 8 ? v.slice(-4) : "";
}

/** What a screen shows: a fixed run of dots, so the length is not given away, then the last four. */
export function maskLast4(last4: string | null | undefined): string {
  return last4 ? `••••${last4}` : "";
}
