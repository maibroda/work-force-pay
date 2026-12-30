/**
 * D8 sealing on write (docs/plans/d8-foundation.md): the logic of the hook that seals bank, tax and pension numbers on EVERY write, so no write path can leave one in the database as plain text.
 * Pure: no database, no environment. src/lib/db.ts wires it in beside the read hook (src/lib/sealed-read.ts); the key service does the sealing.
 *
 * A sealed value is bound to its company, table, column and ROW ID, so the row id has to exist before the value is sealed: a create without an id is given one here.
 * On an employee the keyed hash (to find a duplicate without opening anything) and the last four (to show a masked number) are kept beside each sealed number and are written in the same step.
 *
 * What it will not do, and says so with an error rather than write a plain number:
 *  - seal a value that is already sealed (a sealed value copied from elsewhere would be bound to the wrong row);
 *  - set a number on many rows at once, or inside a nested update (each row needs its own seal): update the rows one at a time;
 *  - seal against a row it cannot find.
 * Clearing a number (null) needs no key and clears the hash and last four with it.
 *
 * It does not touch rows already in the database: those stay as they are until they are back-filled (a separate, backed-up step).
 */
import type { HashKind } from "@/lib/field-crypto";
import { relationsOf, SEALED_COLUMNS, SEALED_JSON, type Place, type RelationMap } from "@/lib/sealed-read";

export class SealedWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealedWriteError";
  }
}

/** `kind` is left out for a secret that is only sealed: it is never searched for or shown masked, so no hash or last four is kept. */
type Companion = { kind?: HashKind; hash?: string; last4?: string };
/** For each sealed column: what kind of number it is, and the columns kept beside it (employee only). */
export const COMPANIONS: Readonly<Record<string, Readonly<Record<string, Companion>>>> = {
  Employee: {
    accountNumber: { kind: "BANK_ACCOUNT", hash: "accountNumberHash", last4: "accountNumberLast4" },
    taxId: { kind: "TAX_ID", hash: "taxIdHash" },
    pensionPin: { kind: "PENSION_PIN", hash: "pensionPinHash" },
  },
  PayrollRecord: { accountNumber: { kind: "BANK_ACCOUNT" }, taxId: { kind: "TAX_ID" }, pensionPin: { kind: "PENSION_PIN" } },
  PaymentTransaction: { accountNumber: { kind: "BANK_ACCOUNT" } },
  User: { totpSecret: {} },
};

export type Protected = { enc: string; hash: string; last4: string };
export type Writer = {
  newId(): string;
  /** A sealed value for a place, without a hash (for a number held inside a JSON column). */
  seal(orgId: string, place: Place, plain: string): Promise<string>;
  /** The sealed value, its keyed hash and its last four; nothing for a blank. */
  protect(orgId: string, kind: HashKind, place: Place, plain: string): Promise<Protected | null>;
  /** The id and company of the row a unique `where` points at, or nothing if there is no such row. */
  rowOf(model: string, where: unknown): Promise<{ id: string; organizationId: string } | null>;
};

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const asArgs = (v: unknown) => (isObject(v) ? v : {});

/** The value a column is being set to: a string, null, or undefined when it is not being set. `{ set }` is unwrapped. */
function valueOf(model: string, col: string, raw: unknown): string | null | undefined {
  const v = isObject(raw) && "set" in raw ? raw.set : raw;
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== "string") throw new SealedWriteError(`${model}.${col} can only be set to text or cleared.`);
  return v.trim() === "" ? null : v;
}

const touched = (model: string, data: Obj) => (SEALED_COLUMNS[model] ?? []).filter((c) => data[c] !== undefined);
/** The JSON columns this write sets to something that HOLDS a number to seal. A value with none (for example the `{ removed: true }` that erasure leaves) needs nothing. */
const touchedJson = (model: string, data: Obj) =>
  Object.entries(SEALED_JSON[model] ?? {})
    .filter(([c, keys]) => isObject(data[c]) && keys.some((k) => typeof (data[c] as Obj)[k] === "string" && ((data[c] as Obj)[k] as string).trim() !== ""))
    .map(([c]) => c);

/** Seals the numbers held inside a JSON column (a change request's old and new values), each bound to its own column, key and row. */
async function sealJson(model: string, out: Obj, row: { id: string; orgId: string }, w: Writer) {
  for (const col of touchedJson(model, out)) {
    const json = out[col];
    if (!isObject(json)) continue;
    const copy: Obj = { ...json };
    for (const k of SEALED_JSON[model][col]) {
      const v = copy[k];
      if (typeof v !== "string" || v.trim() === "") continue;
      if (v.startsWith("enc:")) throw new SealedWriteError(`${model}.${col}.${k} was given a value that is already sealed. Open it first: a sealed value belongs to the row it was sealed for.`);
      copy[k] = await w.seal(row.orgId, { table: model, column: `${col}.${k}`, rowId: row.id }, v.trim());
    }
    out[col] = copy;
  }
}

function clear(model: string, col: string, out: Obj) {
  const c = COMPANIONS[model][col];
  out[col] = null;
  if (c.hash) out[c.hash] = null;
  if (c.last4) out[c.last4] = null;
}

async function sealColumns(model: string, out: Obj, row: { id: string; orgId: string }, w: Writer) {
  for (const col of touched(model, out)) {
    const v = valueOf(model, col, out[col]);
    if (v === undefined) continue;
    if (v === null) {
      clear(model, col, out);
      continue;
    }
    if (v.startsWith("enc:")) throw new SealedWriteError(`${model}.${col} was given a value that is already sealed. Open it first: a sealed value belongs to the row it was sealed for.`);
    const c = COMPANIONS[model][col];
    const place = { table: model, column: col, rowId: row.id };
    if (!c.kind) {
      out[col] = await w.seal(row.orgId, place, v);
      continue;
    }
    const p = await w.protect(row.orgId, c.kind, place, v);
    if (!p) {
      clear(model, col, out);
      continue;
    }
    out[col] = p.enc;
    if (c.hash) out[c.hash] = p.hash;
    if (c.last4) out[c.last4] = p.last4 || null;
  }
}

function orgOf(data: Obj): string | null {
  if (typeof data.organizationId === "string") return data.organizationId;
  const connect = isObject(data.organization) && isObject(data.organization.connect) ? data.organization.connect.id : undefined;
  return typeof connect === "string" ? connect : null;
}

async function createNode(model: string, data: unknown, rel: RelationMap, w: Writer): Promise<Obj> {
  if (!isObject(data)) return data as Obj;
  const out: Obj = { ...data };
  if (touched(model, out).length || touchedJson(model, out).length) {
    const orgId = orgOf(out);
    if (!orgId) throw new SealedWriteError(`A ${model} with a sealed number was created without its company, so it cannot be sealed.`);
    const id = typeof out.id === "string" ? out.id : (out.id = w.newId());
    await sealColumns(model, out, { id: id as string, orgId }, w);
    await sealJson(model, out, { id: id as string, orgId }, w);
  }
  await relations(model, out, rel, w);
  return out;
}

/** A nested update or an update of many rows: only clearing a number is allowed (it needs no row id). */
function clearOnly(model: string, data: unknown, where: string): Obj {
  if (!isObject(data)) return data as Obj;
  const out: Obj = { ...data };
  if (touchedJson(model, out).length) throw new SealedWriteError(`${model}.${touchedJson(model, out)[0]} holds numbers that must be sealed row by row, so it cannot be set ${where}. Update the rows one at a time.`);
  for (const col of touched(model, out)) {
    const v = valueOf(model, col, out[col]);
    if (typeof v === "string") throw new SealedWriteError(`${model}.${col} cannot be set ${where}: each row needs its own seal. Update the rows one at a time.`);
    if (v === null) clear(model, col, out);
  }
  return out;
}

async function updateNode(model: string, where: unknown, data: unknown, w: Writer): Promise<Obj> {
  if (!isObject(data)) return data as Obj;
  const out: Obj = { ...data };
  const cols = touched(model, out);
  const jsonCols = touchedJson(model, out);
  if (!cols.length && !jsonCols.length) return out;
  if (!jsonCols.length && cols.every((c) => valueOf(model, c, out[c]) === null)) return clearOnly(model, out, "here");
  const row = await w.rowOf(model, where);
  if (!row) throw new SealedWriteError(`The ${model} to update was not found, so its number cannot be sealed.`);
  await sealColumns(model, out, { id: row.id, orgId: row.organizationId }, w);
  await sealJson(model, out, { id: row.id, orgId: row.organizationId }, w);
  return out;
}

/** Handles the relation fields of a write: nested creates are sealed; nested updates may only clear a number. */
async function relations(model: string, out: Obj, rel: RelationMap, w: Writer) {
  for (const [field, target] of relationsOf(rel, model)) {
    const v = out[field];
    if (!isObject(v)) continue;
    const next: Obj = { ...v };
    if (v.create !== undefined) next.create = Array.isArray(v.create) ? await Promise.all(v.create.map((d) => createNode(target, d, rel, w))) : await createNode(target, v.create, rel, w);
    if (isObject(v.createMany)) {
      const m = v.createMany;
      next.createMany = { ...m, data: Array.isArray(m.data) ? await Promise.all(m.data.map((d) => createNode(target, d, rel, w))) : await createNode(target, m.data, rel, w) };
    }
    if (v.connectOrCreate !== undefined)
      next.connectOrCreate = await Promise.all(list(v.connectOrCreate).map(async (c) => (isObject(c) ? { ...c, create: await createNode(target, c.create, rel, w) } : c)));
    if (v.upsert !== undefined)
      next.upsert = await Promise.all(list(v.upsert).map(async (u) => (isObject(u) ? { ...u, create: await createNode(target, u.create, rel, w), update: clearOnly(target, u.update, "in a nested upsert") } : u)));
    for (const k of ["update", "updateMany"] as const) {
      if (v[k] === undefined) continue;
      next[k] = list(v[k]).map((u) => (isObject(u) ? { ...u, data: clearOnly(target, "data" in u ? u.data : u, "inside a nested update") } : u));
      if (!Array.isArray(v[k])) next[k] = (next[k] as unknown[])[0];
    }
    out[field] = next;
  }
}

/** Returns `args` with every sealed column sealed, ready to hand to the database. The caller's object is not changed. */
export async function sealWrite(model: string, operation: string, args: unknown, rel: RelationMap, w: Writer): Promise<unknown> {
  const a = asArgs(args);
  switch (operation) {
    case "create":
      return { ...a, data: await createNode(model, a.data, rel, w) };
    case "createMany":
    case "createManyAndReturn":
      return { ...a, data: Array.isArray(a.data) ? await Promise.all(a.data.map((d) => createNode(model, d, rel, w))) : await createNode(model, a.data, rel, w) };
    case "update": {
      const data = await updateNode(model, a.where, a.data, w);
      if (isObject(data)) await relations(model, data, rel, w);
      return { ...a, data };
    }
    case "updateMany":
    case "updateManyAndReturn": {
      const data = clearOnly(model, a.data, "on many rows at once");
      if (isObject(data)) await relations(model, data, rel, w);
      return { ...a, data };
    }
    case "upsert":
      return { ...a, create: await createNode(model, a.create, rel, w), update: await updateNode(model, a.where, a.update, w) };
    default:
      return args;
  }
}
