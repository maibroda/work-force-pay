/**
 * D8-2 (docs/plans/d8-foundation.md): the company's data keys, and sealing, opening and hashing a value with them.
 *
 * Each company has its own pair of data keys: one seals values, one makes the keyed hashes used to find duplicates. They are stored WRAPPED (sealed with a master key), never as they are.
 * The master key lives OUTSIDE the database, the repository, backups and logs: it comes from the server's environment as FIELD_MASTER_KEY_V<n> (base64, exactly 32 bytes), and
 * FIELD_MASTER_KEY_CURRENT says which version wraps new keys (default 1). Old versions stay in the environment for as long as keys wrapped with them exist. Every environment (development,
 * test, staging, production) has its own master key. Production holds it in a secrets manager or key store with two-person offline escrow and a restore that has been tried; losing it loses the
 * sealed values for good. The development key is a labelled, git-ignored secret and guards synthetic data only.
 *
 * Fails closed: with a missing, short or unknown master key every call here throws a FieldKeyError that names the problem but never the key, and nothing is written, so a value is never
 * stored plain as a fallback and a bank number is never quietly shown blank.
 *
 * A company's keys are made on first use. Once any of its keys is DESTROYED (the company's exit), new ones are not made and old values stay shut.
 */
import { randomUUID, randomBytes } from "node:crypto";
import { FieldCryptoError, hashField, last4Of, openField, readField, sealField, type FieldBinding, type HashKind } from "@/lib/field-crypto";
import { db } from "./_base";

export class FieldKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FieldKeyError";
  }
}

const CACHE_MS = 5 * 60_000;
type Keys = { version: number; enc: Buffer; mac: Buffer };
const cache = new Map<string, { at: number; keys: Keys }>();
const inflight = new Map<string, Promise<Keys>>();
export const clearKeyCache = () => {
  cache.clear();
  inflight.clear();
};

/** The master key of a version, from the environment. The message never contains the key. */
export function masterKey(version: number): Buffer {
  const raw = process.env[`FIELD_MASTER_KEY_V${version}`];
  if (!raw) throw new FieldKeyError(`The field-encryption master key (version ${version}) is not set on this server. Set FIELD_MASTER_KEY_V${version} to a base64 32-byte secret.`);
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new FieldKeyError(`The field-encryption master key (version ${version}) is not a base64 32-byte secret.`);
  return key;
}

export function currentMasterVersion(): number {
  const v = Number(process.env.FIELD_MASTER_KEY_CURRENT ?? "1");
  if (!Number.isInteger(v) || v < 1) throw new FieldKeyError("FIELD_MASTER_KEY_CURRENT must be a whole number from 1.");
  return v;
}

/** Where a wrapped key is bound: its own row, so it cannot be moved to another row or company. */
const wrapBinding = (orgId: string, rowId: string, column: "wrappedEnc" | "wrappedMac"): FieldBinding => ({ orgId, table: "OrganizationDataKey", column, rowId });

function unwrap(orgId: string, row: { id: string; wrappedEnc: string; wrappedMac: string }): { enc: Buffer; mac: Buffer } {
  try {
    const open = (stored: string, column: "wrappedEnc" | "wrappedMac") => Buffer.from(openField(stored, (v) => masterKey(v), wrapBinding(orgId, row.id, column)), "base64");
    return { enc: open(row.wrappedEnc, "wrappedEnc"), mac: open(row.wrappedMac, "wrappedMac") };
  } catch (e) {
    if (e instanceof FieldKeyError) throw e;
    throw new FieldKeyError("A company's data key could not be unwrapped: the master key is not the one it was wrapped with, or the stored key was changed.");
  }
}

async function make(orgId: string): Promise<void> {
  if (await db.organizationDataKey.findFirst({ where: { organizationId: orgId, status: "DESTROYED" }, select: { id: true } }))
    throw new FieldKeyError("This company's data keys have been destroyed, so no new ones are made.");
  const masterVersion = currentMasterVersion();
  const master = { version: masterVersion, enc: masterKey(masterVersion) }; // checked before anything is written
  const last = await db.organizationDataKey.findFirst({ where: { organizationId: orgId }, orderBy: { version: "desc" }, select: { version: true } });
  const id = randomUUID(); // the row id is made first: the wrapped keys are bound to it
  const wrap = (raw: Buffer, column: "wrappedEnc" | "wrappedMac") => sealField(raw.toString("base64"), master, wrapBinding(orgId, id, column));
  try {
    await db.organizationDataKey.create({ data: { id, organizationId: orgId, version: (last?.version ?? 0) + 1, wrappedEnc: wrap(randomBytes(32), "wrappedEnc"), wrappedMac: wrap(randomBytes(32), "wrappedMac"), createdBy: "system" } });
  } catch (e) {
    // another request made the company's first key at the same moment: the one active key is whichever got there first
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
}

/** The company's data keys: the active version, or a given older one. Made on first use. */
export async function dataKeys(orgId: string, version?: number): Promise<Keys> {
  const ck = `${orgId}:${version ?? "active"}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.keys;
  // Thousands of values sealed at once (a payroll's records) all ask for the same keys before the first answer is in: they share one lookup instead of making one each.
  let pending = inflight.get(ck);
  if (!pending) {
    pending = loadKeys(orgId, version, ck).finally(() => inflight.delete(ck));
    inflight.set(ck, pending);
  }
  return pending;
}

async function loadKeys(orgId: string, version: number | undefined, ck: string): Promise<Keys> {
  let row = await db.organizationDataKey.findFirst({ where: version ? { organizationId: orgId, version } : { organizationId: orgId, status: "ACTIVE" } });
  if (!row && !version) {
    await make(orgId);
    row = await db.organizationDataKey.findFirst({ where: { organizationId: orgId, status: "ACTIVE" } });
  }
  if (!row) throw new FieldKeyError(version ? `This company has no data key version ${version}.` : "This company's data keys could not be found or made.");
  if (row.status === "DESTROYED") throw new FieldKeyError("This company's data keys have been destroyed, so what was sealed with them cannot be read.");
  const keys: Keys = { version: row.version, ...unwrap(orgId, row) };
  cache.set(ck, { at: Date.now(), keys });
  return keys;
}

export type FieldPlace = { table: string; column: string; rowId: string };

/** Seals a value for a place in this company's data. */
export async function sealValue(orgId: string, place: FieldPlace, plain: string): Promise<string> {
  return sealField(plain, await dataKeys(orgId), { orgId, ...place });
}

/** Opens a stored value. A value still held plain (written before sealing existed) comes back as it is; a sealed one that does not open throws. */
export async function openValue(orgId: string, place: FieldPlace, stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  if (!stored.startsWith("enc:")) return stored;
  const version = Number(stored.split(":")[2]);
  const keys = await dataKeys(orgId, Number.isInteger(version) ? version : undefined);
  try {
    return readField(stored, () => keys.enc, { orgId, ...place });
  } catch (e) {
    if (e instanceof FieldCryptoError) throw new FieldKeyError("A sealed value could not be opened: it was changed, or it is not where it was sealed.");
    throw e;
  }
}

/** The keyed hash of a value in this company; nothing for a blank. */
export async function hashValue(orgId: string, kind: HashKind, value: string | null | undefined): Promise<string | null> {
  if (!value?.trim()) return null;
  return hashField((await dataKeys(orgId)).mac, kind, value);
}

/** What is stored for a number: the sealed value, its hash, and the last four. Nothing for a blank. */
export async function protectValue(orgId: string, kind: HashKind, place: FieldPlace, plain: string | null | undefined): Promise<{ enc: string; hash: string; last4: string } | null> {
  const hash = await hashValue(orgId, kind, plain);
  if (!hash || !plain) return null;
  return { enc: await sealValue(orgId, place, plain.trim()), hash, last4: last4Of(kind, plain) };
}
